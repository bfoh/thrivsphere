import { z } from "zod";
import { mayUse, type ToolFacts, type ToolSettings } from "../rules";
import type { RemoteTool } from "../runtime/types";
import { getBrandKit } from "./brand-kit";
import { fileBlogDraft } from "./file-blog-draft";
import { listPostTitles } from "./post-titles";
import { research } from "./research";
import { getServiceFacts } from "./service-facts";
import { submitResult } from "./submit-result";
import type { ToolDef } from "./types";

/** Every tool this system has. Each later phase adds its own here and nowhere else. */
export const TOOLS: ToolDef[] = [getBrandKit, getServiceFacts, listPostTitles, research, fileBlogDraft, submitResult];

/** The facts the version checks need (rules.ts). */
export const toolFacts = (tools: ToolDef[]): ToolFacts[] => tools.map((t) => ({ key: t.key, loosest: t.loosest, rawOutsiderText: t.rawOutsiderText, changes: t.changes }));

/** The tools one version may use, as the model is shown them. A tool that is off is never mentioned. */
export function remoteTools(settings: ToolSettings, tools: ToolDef[]): RemoteTool[] {
  return tools
    .filter((t) => mayUse({ tools: settings }, t.key))
    .map((t) => {
      const inputSchema = z.toJSONSchema(t.input) as Record<string, unknown>;
      delete inputSchema.$schema;
      return { name: t.key, description: t.description, inputSchema };
    });
}

/**
 * What counts as finishing a task, for a version holding these tools. Part of the first message of
 * every task. Saying it is finished comes last, after whatever has to be filed first.
 */
export function finishLines(settings: ToolSettings, tools: ToolDef[]): string[] {
  const held = tools.filter((t) => t.finishes && mayUse({ tools: settings }, t.key));
  return [...held.filter((t) => t.key !== submitResult.key), ...held.filter((t) => t.key === submitResult.key)].map((t) => t.finishes!);
}

/** What the pages need to put words to a step in the log: each tool's label and what it says when it worked. */
export const toolWords = (tools: ToolDef[]): Record<string, { label: string; did?: string }> => Object.fromEntries(tools.map((t) => [t.key, { label: t.label, did: t.did }]));
