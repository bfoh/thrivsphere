import { getDb } from "@/db";
import { MailError } from "@/lib/mail/errors";
import { PART_BYTES } from "@/lib/mail/files";
import { isUuid } from "@/lib/mail/mailboxes";
import { parse, partQuery, query } from "@/lib/mail/requests";
import { blobFiles, withMail } from "@/lib/mail/server";
import { removeUploads, storePart } from "@/lib/mail/uploads";

type Context = { params: Promise<{ id: string }> };

async function uploadId(context: Context): Promise<string> {
  const { id } = await context.params;
  if (!isUuid(id)) throw new MailError("not_found", "That attachment is no longer waiting. Please add it again.");
  return id;
}

/** One piece of an attachment. Only the person who started it can add to it. */
export const PUT = (request: Request, context: Context) =>
  withMail(request, async (_mail, actor) => {
    const id = await uploadId(context);
    const { part } = parse(partQuery, query(request));
    if (Number(request.headers.get("content-length") ?? 0) > PART_BYTES) throw new MailError("invalid", "That piece is too large.");
    return storePart(getDb(), blobFiles, actor.userId, id, part, Buffer.from(await request.arrayBuffer()));
  });

export const DELETE = (request: Request, context: Context) =>
  withMail(request, async (_mail, actor) => removeUploads(getDb(), blobFiles, actor.userId, [await uploadId(context)]));
