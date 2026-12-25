import { and, asc, eq } from "drizzle-orm";
import { aiTaskContent } from "@/db/schema";
import { TRIAL } from "./config";
import type { Db } from "./context";
import { captionsText, type MediaCaptions } from "./media/captions";
import { scriptText, type MediaScript } from "./media/script";

/** A video script as a trial keeps it, in place of putting it on the Videos page. A trial can keep more than one. */
export type KeptScript = { script: MediaScript; captions: MediaCaptions };
export type KeptScripts = { videoScripts: KeptScript[] };
export const isKeptScripts = (kept: unknown): kept is KeptScripts => Array.isArray((kept as KeptScripts | null)?.videoScripts);

/** The scripts a trial kept, in the order they were written. */
export async function keptScripts(db: Db, taskId: string): Promise<KeptScript[]> {
  const rows = await db
    .select({ body: aiTaskContent.body })
    .from(aiTaskContent)
    .where(and(eq(aiTaskContent.taskId, taskId), eq(aiTaskContent.kind, TRIAL.content)))
    .orderBy(asc(aiTaskContent.createdAt));
  return rows.flatMap(({ body }) => {
    try {
      const kept = (JSON.parse(body) as { videoScript?: KeptScript } | null)?.videoScript;
      return kept?.script && kept.captions ? [kept] : [];
    } catch {
      return [];
    }
  });
}

/** Everything in the kept scripts that a viewer or a reader would meet, as one text. */
export const keptScriptsText = (k: KeptScripts) => k.videoScripts.map((v) => [v.script.title, v.script.idea, scriptText(v.script), captionsText(v.captions)].join("\n\n")).join("\n\n\n");
