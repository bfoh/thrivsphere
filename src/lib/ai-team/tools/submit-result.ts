import { z } from "zod";
import { addressWords, strangeAddress } from "../addresses";
import { defineTool } from "./types";

/**
 * How an AI employee says it has finished. Saying so proves nothing: when the session ends the
 * system checks for itself what was filed, and the task is `done` only if that check passes.
 */
export const submitResult = defineTool({
  key: "submit_result",
  label: "Say the task is finished",
  did: "Said it had finished.",
  explains: "Lets it report that it has finished, with a short account. The system still checks the result itself.",
  description:
    "Call this once, when the task is finished, with a short plain account of what you did and anything the reader should know. " +
    "Do not call it to ask a question or to report that you are stuck.",
  input: z.object({
    summary: z.string().trim().min(1).max(2000),
  }),
  reads: ["task"],
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 1,
  everyone: true,
  always: "Every AI employee needs this: it is how one says it has finished.",
  finishes: "Then call submit_result once, with a short plain account of what you did and anything the reader should check.",
  async run(_ctx, input) {
    // Its account is read by a person. An address that leads away from this website has no place in it. A refused call does not use up the one call a task has.
    const address = strangeAddress(input.summary);
    if (address) return { ok: false, code: "web_address", text: `Your account was not recorded: it includes ${addressWords(address)}. Take that out and call submit_result again.` };
    return { ok: true, text: "Recorded. The task will now be checked." };
  },
});
