import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { brandKitApprovals, brandKitVersions } from "@/db/schema";
import { brandSystemPrompt } from "@/lib/ai/brand-prompt";
import { kitStatus, seedKit, type BrandKit } from "@/lib/brand-kit";
import type { Db } from "../context";
import { defineTool } from "./types";

/** The newest approved brand kit, or the website's own wording until the founder approves one. */
export async function approvedKit(db: Db): Promise<BrandKit> {
  const [versions, approvals] = await Promise.all([
    db.select({ id: brandKitVersions.id, number: brandKitVersions.number, contentHash: brandKitVersions.contentHash, createdAt: brandKitVersions.createdAt }).from(brandKitVersions).orderBy(desc(brandKitVersions.number)),
    db.select({ versionId: brandKitApprovals.versionId, contentHash: brandKitApprovals.contentHash, approvedAt: brandKitApprovals.approvedAt }).from(brandKitApprovals),
  ]);
  const approved = kitStatus(versions, approvals).approved;
  if (!approved) return seedKit();
  const [row] = await db.select({ content: brandKitVersions.content }).from(brandKitVersions).where(eq(brandKitVersions.id, approved.id)).limit(1);
  return row?.content ?? seedKit();
}

/**
 * The approved brand kit and the writing rules, in the same words every other AI feature in the
 * back office is given. It reaches an AI employee inside a task, never in its standing
 * instructions: the provider's copy of a task can be deleted, its copy of the instructions cannot.
 */
export const getBrandKit = defineTool({
  key: "get_brand_kit",
  label: "Read the brand kit and writing rules",
  did: "Read the brand kit and writing rules.",
  explains: "Lets it read the approved brand kit: voice, words to avoid, standard wording and the rules for health claims.",
  description: "Returns the approved brand kit and the writing rules you must follow. Read it before you write anything.",
  input: z.object({}),
  reads: ["brand"],
  knows: "Brand kit and writing rules",
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 2,
  async run({ db }) {
    return { ok: true, text: brandSystemPrompt(await approvedKit(db)) };
  },
});
