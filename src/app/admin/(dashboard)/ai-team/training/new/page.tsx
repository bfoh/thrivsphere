import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { LessonForm } from "@/components/admin/ai-team/LessonForm";
import { TRAINING } from "@/lib/ai-team/config";
import { requireFounderPage } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { employeeNames } from "@/lib/ai-team/training/queries";
import { LESSON_KIND_HELP } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Add to AI team training", robots: { index: false, follow: false } };

/** Write a fact, rule or method by hand. It is filed as a proposal, like any other. */
export default async function NewLessonPage() {
  const actor = await requireFounderPage("aiteam:train", { entity: "ai_lessons", detail: "opened the form to add to AI team training" });
  const [stop, employees] = await Promise.all([stopState(), employeeNames()]);

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title="Add a fact, rule or method"
        description="It is added as a proposal. Nothing changes until it is accepted."
        back={{ href: "/admin/ai-team/training", label: "Training" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />
      <LessonForm mode="add" employees={employees} kindHelp={LESSON_KIND_HELP} max={TRAINING} />
    </div>
  );
}
