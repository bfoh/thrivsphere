import { SITE_URL } from "@/lib/seo";

/**
 * IndexNow: telling search engines straight away that a page has been
 * published, changed or taken down, instead of waiting for them to crawl.
 * Bing (which also feeds Copilot and ChatGPT search), Yandex, Naver, Seznam
 * and Yep share submissions, so one notice reaches all of them.
 *
 * The key is public by design: search engines fetch it from
 * `INDEXNOW_KEY_PATH` on this site to confirm the notice came from the site's
 * owner. It lives at the root, so it covers every address on the site.
 */
export const INDEXNOW_KEY = "1a464e3b16d98fe24e354eb68a35f7f3";
export const INDEXNOW_KEY_PATH = "/indexnow-key.txt";
const ENDPOINT = "https://api.indexnow.org/indexnow";

export function indexNowPayload(paths: string[]) {
  const host = new URL(SITE_URL).host;
  const urlList = [...new Set(paths.map((p) => (p.startsWith("http") ? p : `${SITE_URL}${p}`)))].filter(
    (u) => new URL(u).host === host,
  );
  return { host, key: INDEXNOW_KEY, keyLocation: `${SITE_URL}${INDEXNOW_KEY_PATH}`, urlList };
}

/**
 * Send the notice. Only from the live site: previews and local runs would
 * point search engines at addresses that are not public. Never throws; a
 * failed notice only means the pages wait for the next crawl.
 */
export async function notifyIndexNow(paths: string[]): Promise<void> {
  if (process.env.VERCEL_ENV !== "production") return;
  const payload = indexNowPayload(paths);
  if (!payload.urlList.length) return;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    // 200 and 202 both mean received; anything else is logged for the record.
    if (res.status !== 200 && res.status !== 202) console.error("[indexnow] not accepted", res.status, payload.urlList);
  } catch (err) {
    console.error("[indexnow] not sent", err);
  }
}
