import { listQuery, modifyBody, parse, query, readBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

type Context = { params: Promise<{ mailbox: string }> };

/** A page of a folder, newest first. */
export const GET = (request: Request, { params }: Context) =>
  withMail(request, async (mail) => {
    const q = parse(listQuery, query(request));
    return mail.list((await params).mailbox, { folder: q.folder, unread: q.unread === "1", page: q.page });
  });

/** Mark, star, move, archive or bin messages. */
export const POST = (request: Request, { params }: Context) => withMail(request, async (mail) => mail.modify((await params).mailbox, await readBody(request, modifyBody)));
