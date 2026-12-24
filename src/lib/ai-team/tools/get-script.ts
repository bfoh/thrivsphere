import { eq } from "drizzle-orm";
import { z } from "zod";
import { aiMediaPosts } from "@/db/schema";
import { GIVEN, STUDIO } from "../media/studio";
import { FPS } from "../media/narration";
import { SHAPES } from "../media/mp4";
import { defineTool } from "./types";

const at = (seconds: number) => seconds.toFixed(2);

/**
 * The approved script of the video a task is to make, with when each scene is spoken and where the
 * task's files are. It reads only its own task's video, and only a script a person has approved.
 */
export const getScript = defineTool({
  key: "get_script",
  label: "Read the approved script",
  did: "Read the approved script.",
  explains: "Lets it read the script a person approved for the video it has been asked to make, with the voice's timings. It can read no other script.",
  description:
    "Returns the approved script of the video this task is to make: what the voice says in each scene, the only words allowed on screen, the notes on look and movement, when each scene is spoken, how long the film is, and where your files are. " +
    "Call it first. The idea and the words are fixed: you may not add, change or leave out a word that is spoken or shown.",
  input: z.object({}),
  reads: ["task"],
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 3,
  async run({ db, task }) {
    const [post] = await db.select().from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, task.id)).limit(1);
    if (!post || !post.narration || !post.approvedHash) {
      return { ok: false, code: "no_script", text: "This task has no approved script, so there is no video to make. Say so with submit_result and stop." };
    }
    const { script, narration } = post;
    const { timings } = narration;
    const frames = Math.round(timings.seconds * FPS);
    const look = Object.entries(script.look);
    const text = [
      `The approved script of "${script.title}". The idea and the words are fixed. How it looks and moves is yours.`,
      ...(script.idea ? ["", `The idea: ${script.idea}`] : []),
      ...(look.length ? ["", "Notes on the look of the whole film, which you may improve on:", ...look.map(([k, v]) => `- ${k}: ${v}`)] : []),
      "",
      `The film is exactly ${at(timings.seconds)} seconds long: ${frames} frames at ${FPS} a second, ${SHAPES["9x16"].width} by ${SHAPES["9x16"].height}. The voice is recorded and final, and the film is as long as it.`,
      ...script.scenes.flatMap((scene, i) => {
        const timed = timings.scenes.find((s) => s.id === scene.id);
        return [
          "",
          `Scene ${i + 1} (${scene.id})${timed ? `: on screen from ${at(timed.from)} to ${at(timed.to)} seconds, spoken from ${at(timed.start)} to ${at(timed.end)}` : ""}`,
          `  The voice says: ${scene.say}`,
          scene.show.length ? `  The only words on screen: ${scene.show.map((s) => `"${s}"`).join(", ")}` : "  No words on screen.",
          ...(scene.see ? [`  What is seen: ${scene.see}`] : []),
          ...(scene.move ? [`  How it moves: ${scene.move}`] : []),
        ];
      }),
      "",
      `Your files are in ${STUDIO.uploads}/, read-only: ${STUDIO.kitFile} (the studio kit), ${GIVEN.voice} (the voice), ${GIVEN.timings} and ${GIVEN.timingsPage} (when each scene and phrase is spoken), ${GIVEN.script} (this script, as the kit's checks read it).`,
      `Unpack the kit into a working folder and copy the other four files beside the kit's own.`,
      "",
      `To hand in: film the finished video to ${STUDIO.outputs}/${STUDIO.film}. The recorder leaves the music and effects alone beside it as ${STUDIO.score}: leave that file there. Then call submit_video.`,
    ].join("\n");
    return { ok: true, text, audit: { action: "view", entity: "ai_media_posts", entityId: post.id } };
  },
});
