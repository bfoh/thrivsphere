import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Empty } from "@/components/admin/RecordUI";
import { Notice } from "@/components/admin/ui";
import { usd } from "@/lib/ai/budget-rules";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState, teamOverview } from "@/lib/ai-team/queries";
import { microToUsd } from "@/lib/ai-team/rules";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "AI team", robots: { index: false, follow: false } };

/**
 * The AI team: AI employees that prepare drafts, checks and reports for a person to approve.
 * Switched off unless the developer has turned it on, in which case this page does not exist.
 */
export default async function AiTeamPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", detail: "opened the AI team" });
  const [stop, overview] = await Promise.all([stopState(), teamOverview()]);
  const { spend } = overview;
  const spent = `${usd(microToUsd(spend.spentMicroUsd))} of ${usd(spend.capCents / 100)}`;

  return (
    <div className="adm-page ait-page">
      <AiTeamHead
        title="AI team"
        description="AI employees prepare drafts, checks and reports. A person approves anything before it is used."
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {spend.level !== "ok" && (
        <div style={{ marginBottom: 20 }}>
          <Notice tone={spend.level === "stop" ? "danger" : "warn"}>
            <span>
              {spend.level === "stop"
                ? `The AI team has reached this month's spending limit: ${spent}. No new tasks will start until next month.`
                : `The AI team has used most of this month's spending limit: ${spent}.`}
            </span>
          </Notice>
        </div>
      )}

      {overview.employees === 0 && <Empty>You have no AI employees yet. A content assistant is a good first hire: it drafts blog posts from your brief and files them for review.</Empty>}
    </div>
  );
}
