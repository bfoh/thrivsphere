import { claimBody, parse, parseId, query, readBody, threadQuery } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

type Context = { params: Promise<{ mailbox: string; id: string }> };

/** A conversation, cleaned and ready to read. */
export const GET = (request: Request, { params }: Context) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    const q = parse(threadQuery, query(request));
    return mail.thread(mailbox, { threadId: parseId(decodeURIComponent(id)), messageId: q.message, folder: q.folder });
  });

/** Take on an enquiry in a shared mailbox, or let it go. */
export const POST = (request: Request, { params }: Context) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    return { handling: await mail.claim(mailbox, parseId(decodeURIComponent(id)), (await readBody(request, claimBody)).claimed) };
  });
