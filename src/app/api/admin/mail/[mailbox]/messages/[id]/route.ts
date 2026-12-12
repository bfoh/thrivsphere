import { parseId } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const GET = (request: Request, { params }: { params: Promise<{ mailbox: string; id: string }> }) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    return { message: await mail.message(mailbox, parseId(decodeURIComponent(id))) };
  });
