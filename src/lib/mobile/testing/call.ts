import "./swap";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { during } from "./next-headers";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

const API = join(process.cwd(), "src/app/api");
/** The only parts of the API the app uses. */
const OPEN = ["mobile", "meet", "documents", "portal"];

/** Next's own matching, as far as these routes need it: a named folder first, then a [slot]. */
function find(parts: string[]): { file: string; params: Record<string, string> } | null {
  let dir = API;
  const params: Record<string, string> = {};
  for (const part of parts) {
    const folders = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name);
    const slot = folders.find((f) => /^\[\w+\]$/.test(f));
    if (folders.includes(part) && !part.startsWith("[")) dir = join(dir, part);
    else if (slot) {
      params[slot.slice(1, -1)] = decodeURIComponent(part);
      dir = join(dir, slot);
    } else return null;
  }
  return readdirSync(dir).includes("route.ts") ? { file: join(dir, "route.ts"), params } : null;
}

/** Answer a request with the website's own route file. */
export async function answer(request: Request): Promise<Response> {
  const parts = new URL(request.url).pathname.split("/").filter(Boolean);
  const match = parts[0] === "api" && OPEN.includes(parts[1]) ? find(parts.slice(1)) : null;
  if (!match) return Response.json({ error: "Not found." }, { status: 404 });
  const handler = ((await import(match.file)) as Record<string, Handler | undefined>)[request.method];
  if (!handler) return new Response(null, { status: 405 });
  return during(request, () => handler(request, { params: Promise.resolve(match.params) }));
}

/** Ask as one of the made-up people, or as nobody. */
export async function ask(path: string, who: string | null, o: { body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await answer(
    new Request(`http://app.test${path}`, {
      method: o.body === undefined ? "GET" : "POST",
      headers: { host: "app.test", ...(who ? { authorization: `Bearer stand-in-${who}` } : {}), ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...o.headers },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    })
  );
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}
