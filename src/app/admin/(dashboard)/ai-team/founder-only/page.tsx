import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Card } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Only the founder can open that page", robots: { index: false, follow: false } };

/** Where someone who opened a founder's page by its address is brought (`requireFounderPage`). */
export default async function FounderOnlyPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", detail: "was told that an AI team page is for the founder" });
  const stop = await stopState();
  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title="Only the founder can open that page" back={{ href: "/admin/ai-team", label: "AI team" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />
      <Card>
        <p style={{ margin: 0 }}>Hiring, changing and training AI employees, and posting videos, are for the founder. If something needs doing there, ask them.</p>
      </Card>
    </div>
  );
}
