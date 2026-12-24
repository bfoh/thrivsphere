import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { GiveTaskForm } from "@/components/admin/ai-team/GiveTaskForm";
import { Empty } from "@/components/admin/RecordUI";
import { Card } from "@/components/admin/ui";
import { briefKind } from "@/lib/ai-team/assign";
import { TASK_BUDGET } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { assignable, stopState } from "@/lib/ai-team/queries";
import { minTaskBudgetCents } from "@/lib/ai-team/rules";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Give a task", robots: { index: false, follow: false } };
/** The task starts once the page has been sent, and its first stretch of work can take a few minutes. */
export const maxDuration = 300;

/** Give an AI employee a task. */
export default async function NewTaskPage({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_tasks", action: "view", detail: "opened the form to give an AI employee a task" });
  const [stop, employees, { who }] = await Promise.all([stopState(), assignable(), searchParams]);

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title="Give a task"
        description="The AI employee works on it by itself and files the result for a person to review. Nothing it writes is published."
        back={{ href: "/admin/ai-team/tasks", label: "Tasks" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {stop.stopped ? (
        <Empty>Nothing new can start while all AI employees are stopped.</Empty>
      ) : employees.length === 0 ? (
        <Empty>
          No AI employee is switched on yet. <Link href="/admin/ai-team">Go to the AI team</Link>
        </Empty>
      ) : (
        <Card>
          <GiveTaskForm
            employees={employees.map((e) => ({ id: e.id, name: e.name, kind: briefKind(e), usual: Math.round(e.taskBudgetCents / 100), least: Math.ceil(minTaskBudgetCents(e.tools) / 100) }))}
            most={TASK_BUDGET.maxCents / 100}
            chosen={who}
          />
        </Card>
      )}
    </div>
  );
}
