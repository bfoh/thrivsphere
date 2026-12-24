/**
 * Where the media team's files are kept: voice takes and finished videos. Private storage, read
 * only through this application, which checks who is asking first. Handed in as an interface so
 * the tests keep everything in memory.
 *
 * A path is made by code from ids and fixed words. Nothing an AI employee or a person types is
 * ever part of one.
 */
export type FileStore = {
  /** Stores the bytes at this path, replacing what was there. */
  put(path: string, bytes: Buffer, contentType: string): Promise<void>;
  /** The bytes at this path, or null when nothing is there. */
  get(path: string): Promise<Buffer | null>;
  /** Removes it. Safe when nothing is there. */
  remove(path: string): Promise<void>;
};

/** The paths this code writes to: under one folder, lower-case letters, digits, dots and dashes only. */
const SAFE_PATH = /^ai-media\/[a-z0-9-]+(\/[a-z0-9][a-z0-9.-]*)+$/;

export function assertPath(path: string): void {
  if (!SAFE_PATH.test(path) || path.includes("..")) throw new Error("That is not a path the media team's files are kept at.");
}

/** A store that lives in memory, for the tests. */
export function memoryStore(): FileStore & { files: Map<string, { bytes: Buffer; contentType: string }> } {
  const files = new Map<string, { bytes: Buffer; contentType: string }>();
  return {
    files,
    async put(path, bytes, contentType) {
      assertPath(path);
      files.set(path, { bytes, contentType });
    },
    async get(path) {
      assertPath(path);
      return files.get(path)?.bytes ?? null;
    },
    async remove(path) {
      assertPath(path);
      files.delete(path);
    },
  };
}

/**
 * The real store: Vercel Blob, private. A private blob's own address answers nobody, so the only
 * way to one of these files is through this application.
 */
export function blobStore(): FileStore {
  return {
    async put(path, bytes, contentType) {
      assertPath(path);
      const { put } = await import("@vercel/blob");
      // The path is the record's own: no random ending is added, and writing it again replaces the file.
      await put(path, bytes, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true });
    },
    async get(path) {
      assertPath(path);
      const { get, BlobNotFoundError } = await import("@vercel/blob");
      try {
        const found = await get(path, { access: "private" });
        if (!found?.stream) return null;
        return Buffer.from(await new Response(found.stream).arrayBuffer());
      } catch (err) {
        if (err instanceof BlobNotFoundError) return null;
        throw err;
      }
    },
    async remove(path) {
      assertPath(path);
      const { del } = await import("@vercel/blob");
      await del(path);
    },
  };
}
