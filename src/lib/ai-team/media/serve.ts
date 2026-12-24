/**
 * Sending a stored video to a signed-in person's browser.
 *
 * A browser's player asks for a file in pieces (and Safari will not play one it cannot ask for in
 * pieces), so a request for a range of bytes is answered with that range. Everything here is
 * plain arithmetic on the stored bytes; who may ask is decided before this is reached.
 */

/** The range a request asks for, as first and last byte. Null: the whole file. "bad": a range this file cannot satisfy. */
export function byteRange(header: string | null, size: number): { first: number; last: number } | null | "bad" {
  if (!header) return null;
  // One range only, as every player sends. Anything else is answered with the whole file.
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    // The last so-many bytes.
    const n = Number(m[2]);
    return n > 0 && size > 0 ? { first: Math.max(0, size - n), last: size - 1 } : "bad";
  }
  const first = Number(m[1]);
  const last = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return first < size && first <= last ? { first, last } : "bad";
}

/** A file name made of a title, safe to put in a header: letters, digits and dashes only. */
export function fileName(title: string, ending: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .slice(0, 60);
  return `${base || "video"}.${ending}`;
}

/** How much is handed over at a time. */
export const PIECE_BYTES = 256 * 1024;

/**
 * The bytes as a stream, a piece at a time. The host limits the size of a response that is sent
 * whole (4.5 MB on Vercel, far less than a video) and does not limit one that is streamed.
 */
function inPieces(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      const end = Math.min(at + PIECE_BYTES, bytes.length);
      // A copy, so nothing downstream holds on to the whole file through a view of it.
      controller.enqueue(bytes.slice(at, end));
      at = end;
    },
  });
}

/** The answer to a request for a stored file: all of it, the range asked for, or a refusal of a range it cannot give. */
export function serveBytes(bytes: Buffer, o: { range: string | null; contentType: string; downloadAs?: string }): Response {
  const common: Record<string, string> = {
    "Content-Type": o.contentType,
    "Accept-Ranges": "bytes",
    // Private to the person who asked, and never stored by anything in between.
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    ...(o.downloadAs ? { "Content-Disposition": `attachment; filename="${o.downloadAs}"` } : {}),
  };
  const range = byteRange(o.range, bytes.length);
  if (range === "bad") return new Response(null, { status: 416, headers: { ...common, "Content-Range": `bytes */${bytes.length}` } });
  const part = range ? bytes.subarray(range.first, range.last + 1) : bytes;
  return new Response(inPieces(part), {
    status: range ? 206 : 200,
    headers: { ...common, "Content-Length": String(part.length), ...(range ? { "Content-Range": `bytes ${range.first}-${range.last}/${bytes.length}` } : {}) },
  });
}
