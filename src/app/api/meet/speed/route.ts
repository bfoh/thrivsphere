import { rateLimited } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/route-guard";
import { currentCaller } from "@/lib/meet/server";

/** 400 KB of noise, so nothing on the way can compress it. */
const SIZE = 400_000;
const noise = () => {
  const bytes = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i += 65_536) crypto.getRandomValues(bytes.subarray(i, Math.min(SIZE, i + 65_536)));
  return bytes;
};

/**
 * The connection check before a meeting: send some bytes, take some bytes.
 *
 * Runs against our own server because someone who hasn't been let in has no
 * pass to LiveKit. Nothing is kept.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (rateLimited(`meet:speed:${ip}`, 12, 60_000)) return new Response(null, { status: 429 });
  const { actor } = await currentCaller("speed");
  const guest = /(?:^|;\s*)tm_guest_/.test(request.headers.get("cookie") ?? "");
  if (!actor && !guest) return new Response(null, { status: 403 });
  const up = await request.arrayBuffer();
  if (up.byteLength > 1_000_000) return new Response(null, { status: 413 });
  return new Response(noise(), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
}

/** Something small to time a round trip to. */
export const GET = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
