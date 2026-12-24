import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, TableWrap } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { assignable, stopState, taskList } from "@/lib/ai-team/queries";
import { TASK_BADGE, dateTime, spentOf } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team tasks", robots: { index: false, follow: false } };

/** Every task given to an AI employee, newest first. */
export default async function TasksPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_tasks", detail: "opened the AI team's tasks" });
  const [stop, tasks, free] = await Promise.all([stopState(), taskList(), assignable()]);
  const mayGive = can(actor, "aiteam:assign") && !stop.stopped && free.length > 0;

  return (
    <div className="adm-page ait-page">
      <AiTeamHead title="Tasks" description="What your AI employees have been asked to do, and how each one ended." stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      {mayGive && (
        <div className="ait-actions" style={{ margin: "0 0 20px" }}>
          <Link className="pill pill-teal" href="/admin/ai-team/tasks/new">
            Give a task
          </Link>
        </div>
      )}

      {tasks.length === 0 ? (
        <Empty>No tasks yet.{free.length === 0 ? " A task can be given once an AI employee is hired and switched on." : ""}</Empty>
      ) : (
        <TableWrap>
          <table className="adm-table" data-stack>
            <thead>
              <tr>
                {["Task", "AI employee", "How it stands", "Given by", "When", "Cost"].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => {
                const badge = TASK_BADGE[t.state] ?? { label: t.state, tone: "neutral" as const };
                return (
                  <tr key={t.id}>
                    <td data-label="Task">
                      <Link href={`/admin/ai-team/tasks/${t.id}`}>{t.title}</Link>
                    </td>
                    <td data-label="AI employee">{t.employee}</td>
                    <td data-label="How it stands">
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      {t.dryRun && (
                        <>
                          {" "}
                          <Badge>{t.savedTest ? "Test run" : "Trial"}</Badge>
                        </>
                      )}
                    </td>
                    <td data-label="Given by">{firstName(t.givenBy) ?? "–"}</td>
                    <td data-label="When">{dateTime(t.createdAt)}</td>
                    <td data-label="Cost">{spentOf(t.costMicroUsd, t.budgetCents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
