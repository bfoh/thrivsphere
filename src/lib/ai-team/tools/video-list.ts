import { desc } from "drizzle-orm";
import { z } from "zod";
import { aiMediaPosts } from "@/db/schema";
import { noteProblems } from "../media/script";
import { scriptFacts } from "../media/write";
import { defineTool } from "./types";

const STATE: Record<string, string> = {
  script: "waiting for a person to approve it",
  voice: "approved",
  making: "being made",
  ready: "made",
  not_made: "approved, not made",
  refused: "refused",
  cancelled: "withdrawn",
};

/**
 * The videos there are already, so a new idea does not repeat one, and why a person refused the
 * ones they refused. A reason is a person's own typing, so one that holds anything about
 * somebody, or an address, is left out.
 */
export const listVideos = defineTool({
  key: "list_videos",
  label: "See the videos and scripts there are already",
  did: "Looked at the videos and scripts there are already.",
  explains: "Lets it see the title, the idea and the first line of each script there is, and why a script was refused, so it does not repeat one and learns what was not wanted.",
  description: "Returns the scripts already written: each one's title, idea, opening line and state, and the reason a person gave for refusing one. Do not repeat an idea or an opening line. Learn from the reasons.",
  input: z.object({}),
  reads: ["task"],
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 2,
  async run({ db }) {
    const [videos, facts] = await Promise.all([
      db.select({ title: aiMediaPosts.title, script: aiMediaPosts.script, state: aiMediaPosts.state, note: aiMediaPosts.note }).from(aiMediaPosts).orderBy(desc(aiMediaPosts.createdAt)).limit(40),
      scriptFacts(db),
    ]);
    if (!videos.length) return { ok: true, text: "There are no scripts yet. Yours would be the first." };
    const lines = videos.map((v) => {
      const reason = v.state === "refused" && v.note && !noteProblems(v.note, facts).length ? ` Why it was refused: ${v.note}` : "";
      return `- "${v.title}" (${STATE[v.state] ?? v.state}). Opens with: "${v.script.scenes[0]?.say ?? ""}"${v.script.idea ? ` The idea: ${v.script.idea}` : ""}${reason}`;
    });
    return { ok: true, text: ["The scripts there are, newest first:", ...lines].join("\n") };
  },
});
