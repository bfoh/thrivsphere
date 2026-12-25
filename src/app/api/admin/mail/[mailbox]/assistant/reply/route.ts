import { mailAssistant } from "@/lib/mail/assistant/server";
import { assistantReplyBody, readBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 120;

/** A draft of a reply, for the editor. It is not saved and not sent. */
export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail, actor) => mailAssistant(mail, actor).reply((await params).mailbox, await readBody(request, assistantReplyBody)));
