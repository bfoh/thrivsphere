import "server-only";

import { notFound } from "next/navigation";
import type { Capability } from "@/lib/authz";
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
