import "server-only";

import { notFound, redirect } from "next/navigation";
import { can, ForbiddenError, type Capability } from "@/lib/authz";
import { requireCapability, type GuardOptions } from "@/lib/guard";
import { getCurrentActor } from "@/lib/session";
import { aiTeamEnabled, aiTeamOpenTo } from "./config";

/**
 * The way into every AI team page and action. While the feature is switched off there is nothing
 * there at all, and the same goes for anyone it is not yet open to; otherwise the usual access
 * check and audit row apply.
 */
export async function requireAiTeam(capability: Capability, options: GuardOptions) {
  if (!aiTeamEnabled()) notFound();
  const actor = await getCurrentActor();
  if (actor && !aiTeamOpenTo(actor.userId)) notFound();
  return requireCapability(capability, options);
}

/**
 * For a page only the founder may open. Nothing links another member of the team to one, but a
 * colleague can send them its address. They are told whose it is, where the check alone would
 * leave them on an error page. The refusal is still recorded.
 */
export async function requireFounderPage(capability: Capability, options: GuardOptions) {
  const actor = await requireAiTeam(capability, options).catch((err) => {
    if (err instanceof ForbiddenError) return null;
    throw err;
  });
  if (actor) return actor;
  const refused = await getCurrentActor();
  if (refused && can(refused, "aiteam:view")) redirect("/admin/ai-team/founder-only");
  throw new ForbiddenError();
}
