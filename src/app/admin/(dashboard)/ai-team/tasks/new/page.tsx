import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { GiveTaskForm } from "@/components/admin/ai-team/GiveTaskForm";
import { Empty } from "@/components/admin/RecordUI";
import { Card } from "@/components/admin/ui";
import { briefKind } from "@/lib/ai-team/assign";
import { TASK_BUDGET } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { trialable } from "@/lib/ai-team/employee-queries";
import { assignable, stopState } from "@/lib/ai-team/queries";
import { minTaskBudgetCents } from "@/lib/ai-team/rules";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Give a task", robots: { index: false, follow: false } };
/** The task starts once the page has been sent, and its first stretch of work can take a few minutes. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Give an AI employee a task. */
export default async function NewTaskPage({ searchParams }: { searchParams: Promise<{ who?: string; trial?: string }> }) {
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_tasks", action: "view", detail: "opened the form to give an AI employee a task" });
  const { who, trial } = await searchParams;
  // A trial is for one AI employee, which may not be switched on yet. It is part of hiring, so it is the founder's.
  const asked = trial && UUID.test(trial) && can(actor, "aiteam:manage") ? await trialable(trial) : null;
  // One that makes videos works only from a script a person approves, so it has no trial.
  const trying = asked && briefKind(asked) !== "video" ? asked : null;
  const [stop, all] = await Promise.all([stopState(), trying ? [trying] : assignable()]);
  const employees = all.flatMap((e) => {
    const kind = briefKind(e);
    return kind === "video" ? [] : [{ id: e.id, name: e.name, kind, usual: Math.round(e.taskBudgetCents / 100), least: Math.ceil(minTaskBudgetCents(e.tools) / 100) }];
  });

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title={trying ? `Try ${trying.name}` : "Give a task"}
        description={
          trying
            ? "A trial is one task done for real, with nothing filed. You read what it would have filed on the task's page. It costs about the same as one task, and does not count towards its tasks for the week."
            : "The AI employee works on it by itself and files the result for a person to review. Nothing it writes is published."
        }
        back={trying ? { href: `/admin/ai-team/employees/${trying.id}`, label: trying.name } : { href: "/admin/ai-team/tasks", label: "Tasks" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {asked && !trying ? (
        <Empty>
          {asked.name} makes videos, and a video starts from its script, so it has no trial. <Link href="/admin/ai-team/videos">Go to Videos</Link>
        </Empty>
      ) : stop.stopped ? (
        <Empty>Nothing new can start while all AI employees are stopped.</Empty>
      ) : employees.length === 0 ? (
        <Empty>
          No AI employee is switched on yet. <Link href="/admin/ai-team">Go to the AI team</Link>
        </Empty>
      ) : (
        <Card>
          <GiveTaskForm
            employees={employees}
            most={TASK_BUDGET.maxCents / 100}
            chosen={who}
            trial={!!trying}
          />
        </Card>
      )}
    </div>
  );
}
