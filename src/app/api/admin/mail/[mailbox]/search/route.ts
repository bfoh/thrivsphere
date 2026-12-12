import { readBody, searchBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail) => mail.search((await params).mailbox, await readBody(request, searchBody)));
