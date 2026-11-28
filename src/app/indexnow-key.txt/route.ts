import { INDEXNOW_KEY } from "@/lib/indexnow";

/** The IndexNow key, which search engines fetch to confirm a notice came from this site. */
export const dynamic = "force-static";

export function GET() {
  return new Response(INDEXNOW_KEY, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
