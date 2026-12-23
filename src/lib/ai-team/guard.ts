import "server-only";

import { notFound } from "next/navigation";
import type { Capability } from "@/lib/authz";
import { requireCapability, type GuardOptions } from "@/lib/guard";
import { aiTeamEnabled } from "./config";

/**
 * The way into every AI team page and action. While the feature is switched off there is nothing
 * there at all; once it is on, the usual access check and audit row apply.
 */
export async function requireAiTeam(capability: Capability, options: GuardOptions) {
  if (!aiTeamEnabled()) notFound();
  return requireCapability(capability, options);
}
