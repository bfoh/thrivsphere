import crypto from "node:crypto";
import { aiTeamEnabled } from "@/lib/ai-team/config";
import { sendDue } from "@/lib/ai-team/media/posting";
import { postingDeps } from "@/lib/ai-team/server";

/**
 * Every five minutes: sends the approved videos that are due, and asks a person to look at any
 * send that was cut off. A job of its own, so that a slow platform never holds up the AI team's
 * other work. While posting is switched off nothing can be approved, so there is nothing to send.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  // Fail closed: an unset secret must not mean "open to everyone".
  if (!secret || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  if (!aiTeamEnabled()) return Response.json({ skipped: "off" });
  return Response.json(await sendDue(postingDeps()));
}
