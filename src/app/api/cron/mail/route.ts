import crypto from "node:crypto";
import { upkeep } from "@/lib/mail/accounts";
import { blobFiles, mailContext } from "@/lib/mail/server";

/**
 * Once a day: keeps every Lark sign-in alive (they lapse after about a week
 * otherwise), ends those of people who have left, and deletes attachments
 * that were never sent. Called by Vercel Cron with the shared secret.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  // Fail closed: an unset secret must not mean "open to everyone".
  if (!secret || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  const ctx = mailContext();
  if (!ctx) return Response.json({ skipped: "not set up" });
  return Response.json(await upkeep(ctx, blobFiles));
}
