import { z } from "zod";
import { mayUse, type ToolFacts, type ToolSettings } from "../rules";
import type { RemoteTool } from "../runtime/types";
import { submitResult } from "./submit-result";
import type { ToolDef } from "./types";

/** Every tool this system has. Each later phase adds its own here and nowhere else. */
export const TOOLS: ToolDef[] = [submitResult];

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
