import * as React from "react";
import { AiTeamTabs } from "@/components/admin/ai-team/AiTeamTabs";
import { aiTeamEnabled, aiTeamOpenTo } from "@/lib/ai-team/config";
import { waitingCount } from "@/lib/ai-team/queries";
import { proposedCount } from "@/lib/ai-team/training/queries";
import { can } from "@/lib/authz";
import { getCurrentActor } from "@/lib/session";

/**
 * The AI team's own menu. Each page still checks who may open it; while the feature is switched
 * off, or not yet open to this person, there is no menu, because there are no pages.
 */
export default async function AiTeamLayout({ children }: { children: React.ReactNode }) {
  const actor = aiTeamEnabled() ? await getCurrentActor() : null;
  if (!actor || !aiTeamOpenTo(actor.userId) || !can(actor, "aiteam:view")) return children;
  const [waiting, proposed] = await Promise.all([waitingCount(), proposedCount()]);
  return (
    <>
      <AiTeamTabs waiting={waiting} proposed={proposed} />
      {children}
    </>
  );
}
