import { personBody, readBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";

/** Everyone written to from the mailboxes this person can open, to suggest as they type. */
export const GET = (request: Request) => withMail(request, (mail) => mail.people());

/** Stops suggesting one of them. Nothing in Lark changes. */
export const DELETE = (request: Request) => withMail(request, async (mail) => mail.forgetPerson((await readBody(request, personBody)).address));
