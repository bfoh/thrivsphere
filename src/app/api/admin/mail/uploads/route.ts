import { readBody, uploadBody } from "@/lib/mail/requests";
import { withMail } from "@/lib/mail/server";
import { getDb } from "@/db";
import { startUpload } from "@/lib/mail/uploads";

/** Starts an attachment. The file follows in pieces, each small enough for the host to accept. */
export const POST = (request: Request) => withMail(request, async (_mail, actor) => startUpload(getDb(), actor.userId, await readBody(request, uploadBody)));
