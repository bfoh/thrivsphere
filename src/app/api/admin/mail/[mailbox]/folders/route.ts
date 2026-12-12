import { withMail } from "@/lib/mail/server";

export const GET = (request: Request, { params }: { params: Promise<{ mailbox: string }> }) =>
  withMail(request, async (mail) => ({ folders: await mail.folders((await params).mailbox) }));
