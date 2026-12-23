import crypto from "node:crypto";
import { aiTeamEnabled } from "@/lib/ai-team/config";
import { aiTeamContext } from "@/lib/ai-team/server";
import { settle } from "@/lib/ai-team/settle";

/**
 * Every five minutes: moves on any AI team task that was left waiting, applies deadlines nobody
 * met, and deletes what is past its date. Called by Vercel Cron with the shared secret.
 * While the AI team is switched off it does nothing.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  // Fail closed: an unset secret must not mean "open to everyone".
  if (!secret || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  const ctx = aiTeamContext();
  if (!ctx) return Response.json({ skipped: aiTeamEnabled() ? "not_set_up" : "off" });
  return Response.json(await settle(ctx));
}
