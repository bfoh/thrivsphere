import { inlineQuery, parse, parseId, query } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

export const maxDuration = 60;

/** The pictures sent inside an email, for the reading frame. */
export const GET = (request: Request, { params }: { params: Promise<{ mailbox: string; id: string }> }) =>
  withMail(request, async (mail) => {
    const { mailbox, id } = await params;
    return { images: await mail.inlineImages(mailbox, parseId(decodeURIComponent(id)), parse(inlineQuery, query(request)).ids) };
  });
