import { and, eq, ne } from "drizzle-orm";
import { aiMediaPosts, pricePlans } from "@/db/schema";
import { brand, team } from "@/data/site";
import type { Db } from "../context";
import { approvedKit } from "../tools/brand-kit";
import { captionProblems, parseCaptions, type MediaCaptions } from "./captions";
import { parseScript, scriptHash, scriptProblems, type MediaScript, type ScriptFacts } from "./script";

/**
 * Putting a video's words on record: its script, and the words to post with it. The same checks
 * hold whoever wrote them, a person on the Videos pages or an AI employee in a task. Nothing here
 * approves anything, makes anything or spends anything.
 */

export type PostResult = { ok: true; id: string } | { ok: false; message: string; problems?: string[] };
export const no = (message: string, problems?: string[]) => ({ ok: false as const, message, problems });

type Deps = { db: Db; now: () => Date };

/** What the script checks need that only the system holds: the live prices, the published number, the team's names. */
export async function scriptFacts(db: Db): Promise<ScriptFacts> {
  const plans = await db.select({ amountPence: pricePlans.amountPence }).from(pricePlans).where(eq(pricePlans.active, true));
  // A full name, and its first two words: enough to catch a person being named without refusing an ordinary word that is also a first name.
  const people = team.flatMap((m) => [m.name, m.name.split(/\s+/).slice(0, 2).join(" ")]);
  return { pricesPence: [...new Set(plans.map((p) => p.amountPence))], phone: brand.phone, people: [...new Set(people)] };
}

/** A script as it would be stored, or why it may not be. Nothing is written. */
export async function checkScript(db: Db, input: unknown): Promise<{ ok: true; script: MediaScript; hash: string } | { ok: false; message: string; problems?: string[] }> {
  const parsed = parseScript(input);
  if (!parsed.ok) return no(parsed.message);
  const problems = scriptProblems(parsed.script, await scriptFacts(db));
  if (problems.length) return no("The script cannot be used as it stands.", problems);
  return { ok: true, script: parsed.script, hash: scriptHash(parsed.script) };
}

/** The words to post with a video as they would be stored, or why they may not be. Nothing is written. */
export async function checkCaptions(db: Db, input: unknown): Promise<{ ok: true; captions: MediaCaptions } | { ok: false; message: string; problems?: string[] }> {
  const parsed = parseCaptions(input);
  if (!parsed.ok) return no(parsed.message);
  const [facts, kit] = await Promise.all([scriptFacts(db), approvedKit(db)]);
  const problems = captionProblems(parsed.captions, { ...facts, hashtags: kit.hashtags });
  if (problems.length) return no("The words to post cannot be used as they stand.", problems);
  return parsed;
}

const cleanBrief = (brief: string | undefined) => (brief ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 2000) || null;

/**
 * Write a new script, or change one that has not been approved yet. It is held to the script
 * checks first: one that breaks a rule is not stored, and the writer is told each problem.
 * `captions` are ones that have already passed their own checks.
 */
export async function writeScript(deps: Deps, by: string, input: unknown, opts: { postId?: string; brief?: string; proposedByTask?: string; captions?: MediaCaptions } = {}): Promise<PostResult> {
  const checked = await checkScript(deps.db, input);
  if (!checked.ok) return checked;
  const { script, hash } = checked;
  const now = deps.now();
  const values = { title: script.title, script, scriptHash: hash, brief: cleanBrief(opts.brief), updatedAt: now };

  if (opts.postId) {
    // Only while it waits for approval. An approved script is fixed: the voice and the video are made from it.
    const [changed] = await deps.db
      .update(aiMediaPosts)
      .set(values)
      .where(and(eq(aiMediaPosts.id, opts.postId), eq(aiMediaPosts.state, "script")))
      .returning({ id: aiMediaPosts.id });
    return changed ? { ok: true, id: changed.id } : no("That script has already been approved or refused, so it can no longer be changed.");
  }
  const [made] = await deps.db
    .insert(aiMediaPosts)
    .values({ ...values, state: "script", createdBy: by, proposedByTask: opts.proposedByTask ?? null, captions: opts.captions ?? null, createdAt: now })
    .returning({ id: aiMediaPosts.id });
  return { ok: true, id: made.id };
}

/**
 * Write or change the words to post with a video. They are no part of what is approved to make
 * the video, so they can be changed at any time until its script is refused.
 */
export async function saveCaptions(deps: Deps, postId: string, input: unknown): Promise<PostResult> {
  const checked = await checkCaptions(deps.db, input);
  if (!checked.ok) return checked;
  // `updated_at` is left alone: it is how the scheduled job tells how long a video being made has gone untouched.
  const [saved] = await deps.db
    .update(aiMediaPosts)
    .set({ captions: checked.captions })
    .where(and(eq(aiMediaPosts.id, postId), ne(aiMediaPosts.state, "refused")))
    .returning({ id: aiMediaPosts.id });
  return saved ? { ok: true, id: saved.id } : no("That video could not be found, or its script was refused.");
}
