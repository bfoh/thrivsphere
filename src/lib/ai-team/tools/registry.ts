import { z } from "zod";
import { mayUse, type ToolFacts, type ToolSettings } from "../rules";
import type { RemoteTool } from "../runtime/types";
import { askPerson } from "./ask-person";
import { getBrandKit } from "./brand-kit";
import { getBusinessTotals } from "./business-totals";
import { fileBlogDraft } from "./file-blog-draft";
import { fileFindings } from "./file-findings";
import { fileSummary } from "./file-summary";
import { getProcedure } from "./get-procedure";
import { getRules } from "./get-rules";
import { getScript } from "./get-script";
import { readNotes, saveNote } from "./notes";
import { listPostTitles } from "./post-titles";
import { proposeRule } from "./propose-rule";
import { proposeVideo } from "./propose-video";
import { getPublicPage, listPublicPages } from "./public-pages";
import { research } from "./research";
import { getServiceFacts } from "./service-facts";
import { submitResult } from "./submit-result";
import { submitVideo } from "./submit-video";
import type { ToolDef } from "./types";
import { listVideos } from "./video-list";

/** Every tool this system has. Each later phase adds its own here and nowhere else. */
export const TOOLS: ToolDef[] = [
  getBrandKit,
  getServiceFacts,
  listPostTitles,
  research,
  fileBlogDraft,
  // The page and policy checker.
  getRules,
  listPublicPages,
  getPublicPage,
  fileFindings,
  // The report writer.
  getBusinessTotals,
  fileSummary,
  // The social media manager.
  listVideos,
  proposeVideo,
  // The motion designer.
  getScript,
  submitVideo,
  askPerson,
  proposeRule,
  getProcedure,
  saveNote,
  readNotes,
  submitResult,
];

/**
 * A version's settings with what every AI employee has added: asking a person, proposing a rule,
 * reading a method, saying it has finished. Only a tool the settings do not name is added. One
 * that has been set to off stays off. `added` holds the labels of what was added.
 */
export function withEveryoneTools(settings: ToolSettings, tools: ToolDef[]): { tools: ToolSettings; added: string[] } {
  const missing = tools.filter((t) => t.everyone && !Object.hasOwn(settings, t.key));
  return { tools: { ...settings, ...Object.fromEntries(missing.map((t) => [t.key, "auto" as const])) }, added: missing.map((t) => t.label) };
}

/**
 * An AI employee's standing instructions as the model is given them: what a person wrote for
 * it, then what code adds about the tools it holds, then what it has been taught. The last two
 * are never typed by anyone into the first.
 */
export function standingInstructions(version: { instructions: string; tools: ToolSettings; taught: string }, tools: ToolDef[]): string {
  const guidance = tools.filter((t) => t.guidance && mayUse(version, t.key)).map((t) => `- ${t.guidance}`);
  return [version.instructions.trim(), ...(guidance.length ? [["Working with the people you work for:", ...guidance].join("\n")] : []), ...(version.taught.trim() ? [version.taught.trim()] : [])].join("\n\n");
}

/** The facts the version checks need (rules.ts). */
export const toolFacts = (tools: ToolDef[]): ToolFacts[] => tools.map((t) => ({ key: t.key, loosest: t.loosest, rawOutsiderText: t.rawOutsiderText, changes: t.changes, forSetter: t.forSetter }));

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
