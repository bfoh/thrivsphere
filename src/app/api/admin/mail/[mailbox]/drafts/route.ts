import { composeSchema } from "@/lib/mail/compose";
import { readBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 120;

/** Saves a draft in Lark: a new one, or over the one it came from. */
export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail) => mail.saveDraft((await params).mailbox, await readBody(request, composeSchema)));
