import { mailAssistant } from "@/lib/mail/assistant/server";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 120;

/** What is in the inbox, in a few words each. Asked for by a person; nothing is changed or kept. */
export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail, actor) => mailAssistant(mail, actor).summary((await params).mailbox));
