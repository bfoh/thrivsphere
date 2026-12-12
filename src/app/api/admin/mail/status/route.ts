import { withMail } from "@/lib/mail/server";

/** Unread totals and when mail last arrived. The pages ask this often, so it uses our own records. */
export const GET = (request: Request) => withMail(request, (mail) => mail.status());
