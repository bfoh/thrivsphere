import "server-only";

import { requireCapability, type GuardOptions } from "@/lib/guard";
import { ForbiddenError, UnauthenticatedError, type Actor, type Capability } from "@/lib/authz";

/** Same-site only: a page on another site can't make a signed-in browser call this. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Our phone app: it sends the person's own pass in a header, and no Origin.
 *
 * As safe as `sameOrigin` against another site using someone's signed-in
 * browser: a browser adds cookies by itself but never this header, and it
 * always names the site it is on. Whether the pass is any good is Clerk's to say.
 */
export const fromOurApp = (request: { headers: Pick<Headers, "get"> }): boolean =>
  request.headers.get("origin") === null && /^Bearer \S+$/i.test(request.headers.get("authorization") ?? "");

/** requireCapability for route handlers: an Actor, or the JSON error to send back. */
export async function guardRoute(capability: Capability, options: GuardOptions): Promise<Actor | Response> {
  try {
    return await requireCapability(capability, options);
  } catch (err) {
    if (err instanceof UnauthenticatedError) return Response.json({ error: "Your session has expired. Please sign in again." }, { status: 401 });
    if (err instanceof ForbiddenError) return Response.json({ error: err.message }, { status: 403 });
    throw err;
  }
}
