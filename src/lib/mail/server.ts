import "server-only";

import { del, get, put } from "@vercel/blob";
import { getDb } from "@/db";
import { can, type Actor } from "@/lib/authz";
import { recordAudit } from "@/lib/audit";
import { sameOrigin } from "@/lib/route-guard";
import { getCurrentActor } from "@/lib/session";
import { removeMailAccess } from "./accounts";
import { larkConfig } from "./config";
import { MailError } from "./errors";
import { MailService } from "./service";
import type { FileStore } from "./uploads";

/**
 * Where the mail code meets the app: the real database, storage and sign-in.
 * The modules beside this one take those as arguments so tests can supply
 * their own; `server-only` here keeps all of them out of the browser.
 */
export const blobFiles: FileStore = {
  put: async (path, content) => {
    await put(path, content, { access: "private", contentType: "application/octet-stream", addRandomSuffix: false, allowOverwrite: true });
  },
  get: async (path) => {
    const file = await get(path, { access: "private" });
    return file?.stream ? Buffer.from(await new Response(file.stream).arrayBuffer()) : null;
  },
  remove: async (paths) => {
    if (paths.length > 0) await del(paths);
  },
};

/** Null until the LARK_ variables are set. */
export function mailContext() {
  const config = larkConfig();
  return config ? { db: getDb(), config } : null;
}

export function requireMailContext() {
  const ctx = mailContext();
  if (!ctx) throw new MailError("not_configured", "Mail isn't set up yet.");
  return ctx;
}

/** Nothing about a mailbox may be kept by a browser, a proxy or a CDN. */
export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store, max-age=0", "X-Robots-Tag": "noindex" };

export const mailJson = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

export function mailErrorResponse(err: unknown): Response {
  if (err instanceof MailError) {
    if (err.larkCode) console.warn("[mail] Lark refused", err.code, err.larkCode);
    return mailJson({ error: err.message, code: err.code }, err.status);
  }
  // The name only: a database or network error can quote what it was given.
  console.error("[mail] unexpected", err instanceof Error ? `${err.name}${"code" in err ? ` ${String(err.code)}` : ""}` : "error");
  return mailJson({ error: "Something went wrong. Please try again.", code: "unavailable" }, 500);
}

/**
 * The door to every mail endpoint: a signed-in, active member of staff, and
 * for anything that changes something, a request from our own pages. Opening
 * mail isn't logged each time (the pages ask often); refusals always are.
 */
export async function mailActor(request: Request): Promise<Actor> {
  if (request.method !== "GET" && !sameOrigin(request)) throw new MailError("no_access", "Not allowed.");
  const actor = await getCurrentActor();
  if (!actor || !can(actor, "mail:use")) {
    await recordAudit({ actorId: actor?.userId ?? null, action: "permission_denied", entity: "mail", detail: actor ? `lacks mail:use (role: ${actor.role})` : "unauthenticated attempt: mail:use" });
    throw new MailError("no_access", actor ? "You do not have permission to use mail." : "Your session has expired. Please sign in again.");
  }
  return actor;
}

/** Runs one mail request: checks who it is, does the work, and answers privately. */
export async function withMail(request: Request, work: (service: MailService, actor: Actor) => Promise<Response | object | void>): Promise<Response> {
  let service: MailService | null = null;
  let actor: Actor | null = null;
  try {
    actor = await mailActor(request);
    const me = actor.userId;
    service = new MailService({ ...requireMailContext(), files: blobFiles, audit: (e) => recordAudit({ ...e, actorId: me, entity: "mail_shared_mailboxes" }) }, actor);
    const result = await work(service, actor);
    return result instanceof Response ? result : mailJson(result ?? { ok: true });
  } catch (err) {
    if (err instanceof MailError && err.code === "no_access" && actor && service) {
      await recordAudit({ actorId: actor.userId, action: "permission_denied", entity: "mail", detail: "refused a mailbox" });
    }
    return mailErrorResponse(err);
  } finally {
    await service?.finish();
  }
}

/** Called when someone is blocked, removed, or stops being staff. Never gets in the way of that. */
export async function endMailAccess(userId: string): Promise<void> {
  try {
    await removeMailAccess(getDb(), userId, mailContext());
  } catch (err) {
    console.error("[mail] access not cleared", err instanceof Error ? err.name : "error");
  }
}
