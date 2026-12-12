import { verifySignature } from "@/lib/mail/encryption";
import { MailError } from "@/lib/mail/errors";
import { fetchImage } from "@/lib/mail/image-proxy";
import { mailActor, mailErrorResponse } from "@/lib/mail/server";
import { rateLimited } from "@/lib/rate-limit";

/**
 * A picture from the web inside an email, once the reader has asked to see
 * pictures. Only addresses this server signed while cleaning an email are
 * fetched, so this can't be used to reach anything else.
 */
export async function GET(request: Request) {
  try {
    const actor = await mailActor(request);
    const params = new URL(request.url).searchParams;
    const url = Buffer.from(params.get("u") ?? "", "base64url").toString("utf8");
    if (!url || !verifySignature(url, "image", params.get("s") ?? "")) throw new MailError("no_access", "Not allowed.");
    if (rateLimited(`mail-image:${actor.userId}`, 400, 5 * 60_000)) throw new MailError("rate_limited", "Too many pictures at once.");
    const image = await fetchImage(url);
    return new Response(new Uint8Array(image.body), {
      headers: { "Content-Type": image.type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" },
    });
  } catch (err) {
    return mailErrorResponse(err);
  }
}
