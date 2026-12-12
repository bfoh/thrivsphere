import { parseId } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 120;

type Context = { params: Promise<{ mailbox: string; id: string }> };

export const GET = (request: Request, { params }: Context) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    return { draft: await mail.openDraft(mailbox, parseId(decodeURIComponent(id))) };
  });

export const DELETE = (request: Request, { params }: Context) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    await mail.deleteDraft(mailbox, parseId(decodeURIComponent(id)));
  });
