import { parseId } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 120;

/** Gets a message's files ready to go out with a forwarded email. */
export const POST = (request: Request, { params }: { params: Promise<{ mailbox: string; id: string }> }) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    return mail.copyAttachments(mailbox, parseId(decodeURIComponent(id)));
  });
