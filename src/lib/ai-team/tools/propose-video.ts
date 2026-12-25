import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { aiMediaPosts, aiTaskContent } from "@/db/schema";
import { PROPOSALS, TRIAL } from "../config";
import { captionsInput } from "../media/captions";
import { SCRIPT, scriptHash } from "../media/script";
import { checkCaptions, checkScript, writeScript } from "../media/write";
import { keptScripts, type KeptScript } from "../results-kept";
import { retention } from "../rules";
import { defineTool } from "./types";

/** The guides an AI employee that writes scripts is given. Their text is kept at the provider, not here. */
export const SCRIPT_GUIDES = ["ts-creative-ideas", "ts-script-and-hook", "ts-brand-and-rules", "ts-short-form-platforms", "ts-art-direction"];

const FILED = "Filed. A person will read it, and nothing is made or posted unless they approve it. If the task asks for more scripts, file the next one. When you have filed them all, call submit_result with a short account.";

const text = (max: number, what: string) => z.string().trim().max(max).describe(what);

/**
 * Put one video's script, with the words to post beside it, in front of a person.
 *
 * It lands on the Videos pages as a script waiting for approval, exactly like one a person wrote,
 * and is held to exactly the same checks. It makes nothing and spends nothing: the voice and the
 * video follow only when a person approves the script, and nothing in this system can post.
 */
export const proposeVideo = defineTool({
  key: "propose_video",
  label: "Propose a video: its script and the words to post with it",
  did: "Proposed a video script.",
  explains:
    "Lets it write a script for a short video, with a caption for each platform, and leave it on the Videos page for a person to approve, change or refuse. It works on a sealed computer of its own, only so that it can open the studio's written guides. It cannot have a video made and it cannot post.",
  description:
    `Files one video's script with the words to post beside it, for a person to approve. At most ${PROPOSALS.perTask} in a task, one call for each. ` +
    `A film runs ${SCRIPT.seconds.least} to ${SCRIPT.seconds.most} seconds. The voice speaks about ThriveSphere in the third person; the captions may say "we". ` +
    `Every caption holds the line "ThriveSphere is not an emergency service." and uses only the brand kit's hashtags. ` +
    "The words are checked against the advertising rules, the price list and the published phone number. If it is refused, you are told every problem: fix them all and file it again.",
  input: z.object({
    title: text(SCRIPT.title, "The film's working title.").min(1),
    idea: text(SCRIPT.idea, "The idea of the film in a sentence or two, and why it would stop someone.").min(1),
    scenes: z
      .array(
        z.object({
          say: text(SCRIPT.say, "What the voice says in this scene.").min(1),
          show: z.array(text(SCRIPT.showLine, "One line of words on screen.").min(1)).max(SCRIPT.showLines).describe("The only words on screen in this scene, line by line. Empty for none."),
          see: text(SCRIPT.note, "What is seen: a note for the motion designer. No people, faces or photographs."),
          move: text(SCRIPT.note, "How it moves: a note for the motion designer."),
        })
      )
      .min(SCRIPT.scenes.least)
      .max(SCRIPT.scenes.most),
    look: z.array(z.object({ part: z.string().trim().min(1).max(40).describe("What the note is about, such as: colours."), note: text(400, "The note.").min(1) })).max(12).describe("Notes on the look of the whole film."),
    captions: captionsInput.describe("The words to post with the video, for each platform."),
  }),
  reads: ["task"],
  changes: "files_script",
  loosest: "auto",
  limitPerTask: PROPOSALS.perTask,
  computer: "studio",
  guides: SCRIPT_GUIDES,
  finishes: `File each script the task asks for with propose_video: one, unless it asks for more, and ${PROPOSALS.perTask} at most. If one is refused, fix everything it names and file it again.`,
  async run({ db, now, task }, { captions, look, ...rest }) {
    // The script is kept in the name of the person who gave the task.
    const by = task.setBy;
    if (!by) return { ok: false, code: "no_person", text: "The person who gave this task has left, so there is nobody to file a script for. Say so with submit_result and stop." };
    const [script, posts] = await Promise.all([checkScript(db, { ...rest, look: Object.fromEntries(look.map((l) => [l.part, l.note])) }), checkCaptions(db, captions)]);
    if (!script.ok || !posts.ok) {
      const why = [script, posts].flatMap((c) => (c.ok ? [] : (c.problems ?? [c.message])));
      return { ok: false, code: "script_refused", text: `The script was not filed. Fix all of these, then file it again:\n${why.map((w) => `- ${w}`).join("\n")}` };
    }

    // A test run: every check has run, and the script is kept with the run instead of being filed.
    if (task.dryRun) {
      const kept = await keptScripts(db, task.id);
      if (!kept.some((k) => scriptHash(k.script) === script.hash)) {
        const body: KeptScript = { script: script.script, captions: posts.captions };
        await db.insert(aiTaskContent).values({ taskId: task.id, kind: TRIAL.content, body: JSON.stringify({ videoScript: body }), purgeAfter: retention(now()).contentPurgeAfter, createdAt: now() });
      }
      return { ok: true, text: FILED, resultRef: `${TRIAL.ref}:${task.id}` };
    }

    // A call that was cut off after it saved is found here, and the same script is never filed twice.
    const [already] = await db.select({ id: aiMediaPosts.id }).from(aiMediaPosts).where(and(eq(aiMediaPosts.proposedByTask, task.id), eq(aiMediaPosts.scriptHash, script.hash))).limit(1);
    const filed = already ? { ok: true as const, id: already.id } : await writeScript({ db, now }, by, script.script, { proposedByTask: task.id, captions: posts.captions });
    if (!filed.ok) return { ok: false, code: "script_refused", text: `The script was not filed. ${filed.message}` };
    return { ok: true, text: FILED, resultRef: `ai_media_posts:${filed.id}`, audit: { action: already ? "view" : "create", entity: "ai_media_posts", entityId: filed.id } };
  },
});
