import { cookies } from "next/headers";
import { recordAudit } from "@/lib/audit";
import { can } from "@/lib/authz";
import { completeConnection } from "@/lib/mail/accounts";
import { open, seal } from "@/lib/mail/encryption";
import { MailError } from "@/lib/mail/errors";
import { NOTICE_COOKIE, type MailNotice } from "@/lib/mail/notice";
import { STATE_COOKIE, checkCallback, exchangeCode } from "@/lib/mail/lark-oauth";
import { mailContext } from "@/lib/mail/server";
import { getCurrentActor } from "@/lib/session";

/**
 * Where Lark sends people back after "Connect Lark Mail". This exact address
 * (https://thrivsphere.org/api/lark/callback) is registered in the Lark
 * Developer Console.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const jar = await cookies();
  const cookie = jar.get(STATE_COOKIE)?.value ?? null;
  jar.set(STATE_COOKIE, "", { path: "/api/lark", maxAge: 0, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" });

  const finish = (notice: MailNotice) => {
    jar.set(NOTICE_COOKIE, seal(JSON.stringify(notice), "notice"), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/admin/mail", maxAge: 60 });
    // 303 and a fixed path: the code and state never reach the next page's address.
    return new Response(null, { status: 303, headers: { Location: "/admin/mail/settings", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  };

  const ctx = mailContext();
  if (!ctx) return new Response(null, { status: 303, headers: { Location: "/admin/mail/settings" } });
  const actor = await getCurrentActor();
  if (!actor || !can(actor, "mail:use")) return new Response(null, { status: 303, headers: { Location: "/admin/login" } });

  const refused = async (message: string, detail: string) => {
    await recordAudit({ actorId: actor.userId, action: "permission_denied", entity: "mail_connections", entityId: actor.userId, detail });
    return finish({ tone: "danger", message });
  };

  const checked = checkCallback(open(cookie, "connect"), { state: url.searchParams.get("state"), userId: actor.userId });
  if (!checked.ok) return refused("That sign-in took too long or didn't start here. Please try connecting again.", "Lark sign-in refused: state did not match");
  if (url.searchParams.get("error")) return finish({ tone: "warn", message: "You didn't allow access in Lark, so nothing was connected." });
  const code = url.searchParams.get("code");
  if (!code || code.length > 500) return refused("Lark didn't finish the sign-in. Please try connecting again.", "Lark sign-in refused: no code");

  try {
    const tokens = await exchangeCode(ctx.config, { code, verifier: checked.verifier });
    const { address, reconnected } = await completeConnection(ctx, actor, tokens);
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_connections", entityId: actor.userId, detail: `${reconnected ? "reconnected" : "connected"} Lark mailbox ${address}` });
    return finish({ tone: "ok", message: `Connected as ${address}.` });
  } catch (err) {
    if (err instanceof MailError) {
      console.warn("[mail] connect failed", err.code, err.larkCode ?? "");
      return refused(err.message, `Lark sign-in failed: ${err.code}${err.larkCode ? ` (${err.larkCode})` : ""}`);
    }
    console.error("[mail] connect failed", err instanceof Error ? err.name : "error");
    return finish({ tone: "danger", message: "Something went wrong while connecting. Please try again." });
  }
}
