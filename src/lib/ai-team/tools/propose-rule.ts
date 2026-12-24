import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { aiLessons, aiRequests } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { addressWords, strangeAddress } from "../addresses";
import { TRAINING } from "../config";
import { answerWords } from "../requests";
import { defineTool } from "./types";

/** Text compared loosely: case, spacing and quotation marks do not count. */
const loose = (text: string) => text.toLowerCase().replace(/["'“”‘’]/g, "").replace(/\s+/g, " ").trim();

/**
 * How an AI employee turns a correction into a proposed rule. It must quote words a person
 * actually gave as an answer on this task: an AI employee cannot propose a rule from its own
 * text, or from anything it read elsewhere. What it proposes changes nothing. It goes to
 * Training, where a person who may train accepts it, rewords it or refuses it.
 */
export const proposeRule = defineTool({
  key: "propose_rule",
  label: "Propose a rule",
  did: "Proposed a rule for a person to decide on.",
  explains: "Lets it suggest a rule for next time, quoting what a person told it. Nothing changes until someone accepts the rule in Training.",
  description:
    "Proposes a rule for future tasks, when a person's answer on this task corrects how you work in a way that would apply again. " +
    "quote: the person's own words from their answer, copied exactly. rule: the rule in one or two plain sentences. title: a few words naming it. " +
    "A person decides whether it becomes a rule. It does not apply to this task or any other until they do.",
  input: z.object({
    title: z.string().trim().min(3).max(TRAINING.title),
    rule: z.string().trim().min(10).max(TRAINING.rule),
    quote: z.string().trim().min(3).max(300),
  }),
  reads: ["task"],
  changes: "raises_request",
  loosest: "auto",
  limitPerTask: TRAINING.proposalsPerTask,
  everyone: true,
  guidance: "If a person's answer corrects how you work in a way that would apply to later tasks, you may call propose_rule, quoting their words. A person decides whether it becomes a rule.",
  async run({ db, now, task, employee }, input) {
    const found = personalDataFound([input.title, input.rule, input.quote].join("\n"));
    if (found) return { ok: false, code: "personal_data", text: `The rule was not proposed: it includes ${found}. Take that out.` };
    const address = strangeAddress([input.title, input.rule].join("\n"));
    if (address) return { ok: false, code: "web_address", text: `The rule was not proposed: it includes ${addressWords(address)}. Take that out.` };

    // The corrections on this task: what people answered, in their own words or by the option they picked.
    const answered = await db
      .select({ id: aiRequests.id, options: aiRequests.options, answer: aiRequests.answer })
      .from(aiRequests)
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "answered")));
    const quote = loose(input.quote);
    const source = answered.map((r) => ({ id: r.id, words: answerWords(r) })).find((r) => r.words && quote.length > 0 && loose(r.words).includes(quote));
    if (!source?.words) return { ok: false, code: "no_such_correction", text: "The rule was not proposed: that quote does not appear in anything a person has answered on this task. Propose a rule only from a person's own words." };

    if (task.dryRun) return { ok: true, text: "Noted. This is a trial run, so nothing was proposed." };

    const [lesson] = await db
      .insert(aiLessons)
      .values({
        employeeId: employee.id,
        kind: "rule",
        title: input.title,
        body: input.rule,
        proposedBy: "ai_employee",
        sourceRequestId: source.id,
        sourceTaskId: task.id,
        sourceQuote: source.words.slice(0, TRAINING.quote),
        createdAt: now(),
        updatedAt: now(),
      })
      .returning({ id: aiLessons.id });
    return { ok: true, text: "Proposed. A person will decide whether it becomes a rule. Until then it does not apply.", audit: { action: "create", entity: "ai_lessons", entityId: lesson.id } };
  },
});
