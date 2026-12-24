import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { aiRequests, aiTaskSteps } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { addressWords, strangeAddress } from "../addresses";
import { TRAINING } from "../config";
import { ASK, QUESTION_KINDS, raiseQuestion } from "../requests";
import { defineTool } from "./types";

/**
 * How an AI employee asks a person. The question goes to the inbox and the task waits. The
 * person's answer comes back as this call's result, so the AI employee carries on from where it
 * stopped, in the same piece of work.
 *
 * In a test run nobody is there to answer, so it is told to go with what it recommended.
 */
export const askPerson = defineTool({
  key: "ask_person",
  label: "Ask a person",
  did: "Asked a person, and was answered.",
  explains: "Lets it put a question in the inbox when the task is unclear, it is stuck, or it needs something it has not been given. The task waits for the answer.",
  description:
    "Asks a person a question and waits for their answer, which is returned to you. Use it when the task leaves out something only a person can know, when you are stuck, or when you need something you have not been given. " +
    "Ask one clear question that can be answered in under a minute. Say what you have tried. Give two or three options that are each a full answer, and say which you recommend. " +
    "kind: 'question' to clear up the task; 'access' when you need an ability you do not have; 'training' when you do not know how to do it; 'exception' to ask to depart from a rule; 'blocked' when you cannot go on. " +
    "Never include anyone's name or contact details. If nobody answers within three days the task stops.",
  input: z.object({
    kind: z.enum(QUESTION_KINDS),
    question: z.string().trim().min(10).max(600),
    tried: z.string().trim().max(600).optional().describe("What you have already done or tried, in a sentence or two."),
    options: z.array(z.string().trim().min(1).max(200)).min(2).max(3),
    recommended: z.number().int().min(1).max(3).describe("Which option you recommend: 1 for the first."),
  }),
  reads: ["task"],
  changes: "raises_request",
  loosest: "auto",
  limitPerTask: TRAINING.asksPerTask,
  everyone: true,
  guidance:
    "If the task leaves out something only a person can know, if you are stuck, or if you need something you have not been given, call ask_person and wait for the answer. Do not guess at what only a person can know, and do not ask about what you can sensibly decide yourself.",
  async run({ db, now, task }, input) {
    if (input.recommended > input.options.length) return { ok: false, code: "bad_input", text: "The option you recommend must be one of the options you gave." };
    const found = personalDataFound([input.question, input.tried ?? "", ...input.options].join("\n"));
    if (found) return { ok: false, code: "personal_data", text: `Your question was not sent: it includes ${found}. Take that out and ask again.` };
    // A question is read by a person, who may follow an address in it. One that leads away from this website is not passed on.
    const address = strangeAddress([input.question, input.tried ?? "", ...input.options].join("\n"));
    if (address) return { ok: false, code: "web_address", text: `Your question was not sent: it includes ${addressWords(address)}. Take that out and ask again.` };

    if (task.dryRun) return { ok: true, text: "This is a trial run, so nobody is here to answer. Go with the option you recommended, and say in your account that you did." };

    const question = { kind: input.kind, ask: input.question, tried: input.tried || null, options: input.options, recommended: input.recommended - 1 };
    let requestId = await raiseQuestion(db, now(), task, question);
    if (!requestId) {
      const [waiting] = await db
        .select({ id: aiTaskSteps.id })
        .from(aiTaskSteps)
        .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, "ask_person"), eq(aiTaskSteps.outcome, "waiting")))
        .limit(1);
      if (waiting) return { ok: false, code: "already_asked", text: "You already have a question waiting for an answer. Ask one question at a time." };
      // A question is open that no call is waiting on: its call was cut off after it reached the
      // inbox. Its answer could go nowhere, so it is withdrawn and this one takes its place.
      await db
        .update(aiRequests)
        .set({ state: "cancelled" })
        .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.trigger, ASK), eq(aiRequests.state, "open")));
      requestId = await raiseQuestion(db, now(), task, question);
      if (!requestId) return { ok: false, code: "already_asked", text: "You already have a question waiting for an answer. Ask one question at a time." };
    }
    return { ok: true, text: "", waitsFor: requestId, audit: { action: "create", entity: "ai_requests", entityId: requestId } };
  },
});
