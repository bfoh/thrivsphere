import { sendSchema } from "@/lib/mail/compose";
import { readBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 300;

/** Sends one email, once. See MailService.send for how repeats are stopped. */
export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail) => mail.send((await params).mailbox, await readBody(request, sendSchema)));
