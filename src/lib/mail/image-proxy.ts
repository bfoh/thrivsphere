import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { MailError } from "./errors";
import { imageType } from "./service";

/**
 * Fetches a picture from the web for an email being read, so the sender sees
 * our server and not the reader's computer or where they are.
 *
 * The address came from a stranger's email. It is only ever fetched over
 * HTTPS, from a public address (checked on the address actually connected to),
 * with no cookies, a size limit, and only if the bytes are a picture.
 */
const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) {
  blocked.addSubnet(net, bits, "ipv4");
}
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const oddV6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) oddV6.addSubnet(net, bits, "ipv6");

/** False for anything inside a network, on this machine, or reserved. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) return publicV6.check(ip, "ipv6") && !oddV6.check(ip, "ipv6");
  return false;
}

/** Checked at the moment of connecting, so a name can't change its answer in between. */
const publicOnly: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    const list = (addresses as LookupAddress[] | undefined) ?? [];
    if (err || list.length === 0 || !list.every((a) => isPublicAddress(a.address))) {
      callback(err ?? Object.assign(new Error("address not allowed"), { code: "EACCES" }), "", 4);
      return;
    }
    if (options.all) (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

export function checkImageUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // A bare IP skips the name lookup, so it is checked here.
    if (isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(?:local|internal|localhost)$/i.test(host)) return null;
    return url;
  } catch {
    return null;
  }
}

function get(url: URL): Promise<{ status: number; location: string | null; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: "GET", lookup: publicOnly, agent: false, headers: { Accept: "image/webp,image/png,image/jpeg,image/gif", "User-Agent": "Mozilla/5.0 (compatible; MailImageProxy)" }, signal: AbortSignal.timeout(TIMEOUT_MS) }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.destroy();
        resolve({ status, location: res.headers.location ?? null, body: Buffer.alloc(0) });
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) req.destroy(new Error("too large"));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve({ status, location: null, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export async function fetchImage(raw: string): Promise<{ type: string; body: Buffer }> {
  const unavailable = () => new MailError("not_found", "That picture couldn't be loaded.");
  let next: string = raw;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const url = checkImageUrl(next);
    if (!url) throw unavailable();
    const r = await get(url).catch(() => null);
    if (!r) throw unavailable();
    if (r.location) {
      next = new URL(r.location, url).toString();
      continue;
    }
    const type = r.status === 200 ? imageType(r.body) : null;
    if (!type) throw unavailable();
    return { type, body: r.body };
  }
  throw unavailable();
}
