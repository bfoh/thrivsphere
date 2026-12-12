import crypto from "node:crypto";
import { cookies } from "next/headers";
import { seal } from "@/lib/mail/encryption";
import { STATE_COOKIE, STATE_MINUTES, authorizeUrl, newPkce, type PendingConnect } from "@/lib/mail/lark-oauth";
import { mailActor, mailErrorResponse, mailJson, requireMailContext } from "@/lib/mail/server";

/**
 * Starts "Connect Lark Mail". What we need when the person comes back (the
 * state and the PKCE verifier) waits in a sealed cookie only this server can
 * read, tied to them and good for ten minutes.
 */
export async function POST(request: Request) {
  try {
    const actor = await mailActor(request);
    const { config } = requireMailContext();
    const state = crypto.randomBytes(32).toString("base64url");
    const { verifier, challenge } = newPkce();
    const pending: PendingConnect = { state, verifier, userId: actor.userId, expires: Date.now() + STATE_MINUTES * 60_000 };
    (await cookies()).set(STATE_COOKIE, seal(JSON.stringify(pending), "connect"), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/lark",
      maxAge: STATE_MINUTES * 60,
    });
    return mailJson({ url: authorizeUrl(config, { state, challenge }) });
  } catch (err) {
    return mailErrorResponse(err);
  }
}
