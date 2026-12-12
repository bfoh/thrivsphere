import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { mailUploads } from "@/db/schema/mail";
import { safeContentType, type OutgoingFile } from "./compose";
import { MailError } from "./errors";
import { MAX_TOTAL_BYTES, PART_BYTES, checkUpload, safeFilename } from "./files";
import type { Db } from "./token-manager";
import type { UploadView } from "./types";

/**
 * Attachments on their way out. Kept in private storage in pieces until the
 * email is sent, then deleted; anything left behind goes after two days.
 */
export type FileStore = {
  put: (path: string, content: Buffer) => Promise<void>;
  get: (path: string) => Promise<Buffer | null>;
  remove: (paths: string[]) => Promise<void>;
};

const PENDING_LIMIT = 100_000_000;
const path = (userId: string, id: string, part: number) => `mail/${userId}/${id}/${part}`;

export function partSize(bytes: number, parts: number, part: number): number {
  return part < parts - 1 ? PART_BYTES : bytes - PART_BYTES * (parts - 1);
}

async function pendingBytes(db: Db, userId: string): Promise<number> {
  const [row] = await db.select({ n: sql<string>`coalesce(sum(${mailUploads.bytes}), 0)` }).from(mailUploads).where(eq(mailUploads.userId, userId));
  return Number(row?.n ?? 0);
}

export async function startUpload(db: Db, userId: string, file: { filename: string; contentType: string; bytes: number }): Promise<UploadView & { parts: number; partBytes: number }> {
  const filename = safeFilename(file.filename);
  const problem = checkUpload({ name: filename, size: file.bytes }, { bytes: 0, count: 0 });
  if (problem) throw new MailError("invalid", problem);
  if ((await pendingBytes(db, userId)) + file.bytes > PENDING_LIMIT) throw new MailError("rate_limited", "You have a lot of attachments waiting in other drafts. Send or discard one first.");
  const parts = Math.ceil(file.bytes / PART_BYTES);
  const [row] = await db
    .insert(mailUploads)
    .values({ userId, filename, contentType: safeContentType(file.contentType), bytes: file.bytes, parts })
    .returning({ id: mailUploads.id });
  return { id: row.id, filename, bytes: file.bytes, parts, partBytes: PART_BYTES };
}

export async function storePart(db: Db, files: FileStore, userId: string, id: string, part: number, content: Buffer): Promise<{ complete: boolean }> {
  const [row] = await db.select().from(mailUploads).where(and(eq(mailUploads.id, id), eq(mailUploads.userId, userId))).limit(1);
  if (!row || row.complete) throw new MailError("not_found", "That attachment is no longer waiting. Please add it again.");
  if (!Number.isInteger(part) || part < 0 || part >= row.parts || content.length !== partSize(row.bytes, row.parts, part)) {
    throw new MailError("invalid", "The attachment didn't upload properly. Please add it again.");
  }
  await files.put(path(userId, id, part), content);
  const complete = part === row.parts - 1;
  if (complete) await db.update(mailUploads).set({ complete: true }).where(eq(mailUploads.id, id));
  return { complete };
}

/** A file the server already has, such as one being forwarded. */
export async function storeWhole(db: Db, files: FileStore, userId: string, file: { filename: string; contentType: string; content: Buffer }): Promise<UploadView> {
  const filename = safeFilename(file.filename);
  const [row] = await db
    .insert(mailUploads)
    .values({ userId, filename, contentType: safeContentType(file.contentType), bytes: file.content.length, parts: 1, complete: false })
    .returning({ id: mailUploads.id });
  await files.put(path(userId, row.id, 0), file.content);
  await db.update(mailUploads).set({ complete: true }).where(eq(mailUploads.id, row.id));
  return { id: row.id, filename, bytes: file.content.length };
}

/** The person's own uploads, put back together in the order asked for. */
export async function loadUploads(db: Db, files: FileStore, userId: string, ids: string[]): Promise<OutgoingFile[]> {
  if (ids.length === 0) return [];
  const rows = await db.select().from(mailUploads).where(and(eq(mailUploads.userId, userId), inArray(mailUploads.id, ids)));
  if (rows.reduce((n, r) => n + r.bytes, 0) > MAX_TOTAL_BYTES) throw new MailError("invalid", `Attachments can be up to ${MAX_TOTAL_BYTES / 1_000_000} MB in total.`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: OutgoingFile[] = [];
  for (const id of [...new Set(ids)]) {
    const row = byId.get(id);
    if (!row || !row.complete) throw new MailError("invalid", "An attachment is missing or hasn't finished uploading. Please remove it and add it again.");
    const pieces: Buffer[] = [];
    for (let part = 0; part < row.parts; part++) {
      const piece = await files.get(path(userId, id, part));
      if (!piece) throw new MailError("invalid", `"${row.filename}" couldn't be read. Please remove it and add it again.`);
      pieces.push(piece);
    }
    const content = Buffer.concat(pieces);
    // A shortened file must never go out looking whole.
    if (content.length !== row.bytes) throw new MailError("invalid", `"${row.filename}" didn't upload properly. Please remove it and add it again.`);
    out.push({ filename: row.filename, contentType: row.contentType, content });
  }
  return out;
}

async function removeRows(db: Db, files: FileStore, rows: (typeof mailUploads.$inferSelect)[]): Promise<void> {
  if (rows.length === 0) return;
  await files.remove(rows.flatMap((r) => Array.from({ length: r.parts }, (_, part) => path(r.userId, r.id, part))));
  await db.delete(mailUploads).where(inArray(mailUploads.id, rows.map((r) => r.id)));
}

export async function removeUploads(db: Db, files: FileStore, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await removeRows(db, files, await db.select().from(mailUploads).where(and(eq(mailUploads.userId, userId), inArray(mailUploads.id, ids))));
}

export async function purgeUploads(db: Db, files: FileStore, now: Date): Promise<number> {
  const rows = await db.select().from(mailUploads).where(lt(mailUploads.createdAt, new Date(now.getTime() - 2 * 86_400_000))).limit(200);
  await removeRows(db, files, rows);
  return rows.length;
}
