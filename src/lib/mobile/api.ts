import "server-only";

import { ForbiddenError, UnauthenticatedError, isStaff, type Actor, type Capability } from "@/lib/authz";
import { requireCapability, type GuardOptions } from "@/lib/guard";
import { getOnboardingState } from "@/lib/onboarding";
import { rateLimited } from "@/lib/rate-limit";
import { fromOurApp } from "@/lib/route-guard";
import { getCurrentActor } from "@/lib/session";
import { errorName } from "@/lib/error-name";

/**
 * The phone app's door to the website.
 *
 * It decides nothing of its own. Each route calls the same guards, queries and
 * rules as the page it stands beside, and those write the same access log.
 */

/** What the app acts on. The words beside it are only for showing. */
export type ProblemCode = "signed_out" | "no_access" | "register" | "not_found" | "invalid" | "too_many" | "failed";

export class Problem extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ProblemCode,
    message: string
  ) {
    super(message);
  }
}

const headers = { "Cache-Control": "no-store" };
const refuse = (p: Problem) => Response.json({ error: p.message, code: p.code }, { status: p.status, headers });
const signedOut = () => new Problem(401, "signed_out", "Please sign in again.");

/** One route: asks for the app's pass, never a cookie, and turns any refusal into words. */
export function mobileRoute<C>(handler: (request: Request, context: C) => Promise<object>) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      if (!fromOurApp(request)) throw signedOut();
      return Response.json(await handler(request, context), { headers });
    } catch (err) {
      if (err instanceof Problem) return refuse(err);
      if (err instanceof UnauthenticatedError) return refuse(signedOut());
      if (err instanceof ForbiddenError) return refuse(new Problem(403, "no_access", err.message));
      // The error's own words could hold someone's details, so only its name is kept.
      console.error("[mobile] request failed", errorName(err));
      return refuse(new Problem(500, "failed", "Something went wrong. Please try again."));
    }
  };
}

/** Whoever is signed in, if their account is open. */
export async function appActor(): Promise<Actor> {
  const actor = await getCurrentActor();
  if (!actor) throw signedOut();
  if (actor.status !== "active") throw new Problem(403, "no_access", "This account is closed. Please contact us if that seems wrong.");
  if (rateLimited(`mobile:${actor.userId}`, 240, 60_000)) throw new Problem(429, "too_many", "Too many tries. Please wait a moment.");
  return actor;
}

/** Staff who may do this, checked and logged as on the website. */
export async function appStaff(capability: Capability, options: GuardOptions): Promise<Actor> {
  await appActor();
  return requireCapability(capability, options);
}

/** `requirePortalClient` for the app: a client who has finished registering. */
export async function appClient() {
  const actor = await appActor();
  const state = await getOnboardingState(actor.userId);
  if (state.step === "complete" && state.clientId) return { ...state, actor, clientId: state.clientId };
  if (isStaff(actor) && !state.clientId) throw new Problem(403, "no_access", "This part of the app is for clients.");
  throw new Problem(403, "register", "Please finish registering first.");
}

/** Where a session is held: our own video call, someone else's web address, or not known yet. */
export type Place = { meeting: string } | { url: string } | null;

/** From `joinHref`, which gives the website one address for both kinds. */
export function placeOf(href: string | null): Place {
  if (!href) return null;
  const meeting = /^\/meet\/([A-Za-z0-9_-]{24})$/.exec(href)?.[1];
  return meeting ? { meeting } : { url: href };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type WithId = { params: Promise<{ id: string }> };

export const notFound = (what: string) => new Problem(404, "not_found", `We couldn't find that ${what}.`);

export async function idFrom(context: WithId, what: string): Promise<string> {
  return idIn((await context.params).id, what);
}

export function idIn(id: unknown, what: string): string {
  if (typeof id !== "string" || !UUID.test(id)) throw notFound(what);
  return id;
}

const MAX_BODY = 200_000;

/** What the app sent: a plain JSON object, and not a huge one. */
export async function sent(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Problem(413, "invalid", "That's too much to send at once.");
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new Problem(400, "invalid", "Something went wrong. Please try again.");
}

/** One of several things a screen can do, named in `what`. */
export function oneOf<T>(options: Record<string, T>, what: unknown): T {
  if (typeof what === "string" && Object.hasOwn(options, what)) return options[what];
  throw new Problem(400, "invalid", "Something went wrong. Please try again.");
}

export type Outcome<S> = S | { status: "go"; to: string };

/**
 * Do what one of the website's own forms does, by calling the same action.
 *
 * `true` is a ticked box, and a list is several ticked boxes with one name.
 * An action that ends by sending the browser somewhere says where in `to`.
 */
export async function submit<S extends { status: string; message: string }>(
  action: (prev: S, form: FormData) => Promise<S>,
  values: Record<string, unknown>
): Promise<Outcome<S>> {
  const form = new FormData();
  for (const [name, v] of Object.entries(values))
    for (const one of Array.isArray(v) ? v : [v]) {
      if (typeof one === "string") form.append(name, one);
      else if (typeof one === "number") form.append(name, String(one));
      else if (one === true) form.append(name, "on");
    }
  try {
    return await action({ status: "idle", message: "" } as S, form);
  } catch (err) {
    // How next/navigation's redirect() leaves an action: "NEXT_REDIRECT;replace;<url>;307;".
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) throw err;
    const to = digest.split(";").slice(2, -2).join(";");
    if (to === "/sign-in") throw signedOut();
    return { status: "go", to };
  }
}
