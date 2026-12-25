import "server-only";

import { getDb } from "@/db";
import { can, type Actor } from "@/lib/authz";
import { MailError } from "../errors";
import type { MailService } from "../service";
import { anthropicAsk } from "./ask";
import { MailAssistant } from "./assistant";
import { assistantKey } from "./config";

export const assistantOn = (actor: Actor) => assistantKey() !== null && can(actor, "mail:assistant");

/** Switched off, it is not there at all. */
export function mailAssistant(mail: MailService, actor: Actor): MailAssistant {
  const key = assistantKey();
  if (!key) throw new MailError("not_found", "The email assistant is not switched on.");
  return new MailAssistant({ db: getDb(), mail, ask: anthropicAsk(key) }, actor);
}
