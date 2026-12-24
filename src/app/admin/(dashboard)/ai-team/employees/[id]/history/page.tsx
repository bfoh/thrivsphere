import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { restoreVersionAction } from "@/app/actions/ai-employees";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Fold } from "@/components/admin/ai-team/parts";
import { testsWords } from "@/components/admin/ai-team/training";
import { Badge, Card } from "@/components/admin/ui";
import { versionHistory } from "@/lib/ai-team/employee-queries";
import { employeeWithVersion } from "@/lib/ai-team/employees";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { mayUse } from "@/lib/ai-team/rules";
import { TOOLS } from "@/lib/ai-team/tools/registry";
import { testEstimate } from "@/lib/ai-team/training/tests";
import { dateTime, dollars, estimateWords } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI employee history", robots: { index: false, follow: false } };
/** Saved tests, when the person asks for them, start once the page has been sent. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE: Record<string, { label: string; tone: "ok" | "info" | "neutral" }> = {
  live: { label: "In use", tone: "ok" },
  testing: { label: "Being tested", tone: "info" },
  replaced: { label: "Replaced", tone: "neutral" },
  draft: { label: "Not used", tone: "neutral" },
};
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Every version of one AI employee: when, who, why, what it could do then, and a way to bring it back. */
export default async function EmployeeHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", entityId: id, detail: "opened an AI employee's history" });
  const db = getDb();
  const [stop, row, versions] = await Promise.all([stopState(), employeeWithVersion(db, id), versionHistory(id)]);
  if (!row) notFound();
  const mayManage = can(actor, "aiteam:manage");
  const tests = mayManage ? await testEstimate(db, id, row.live.taskBudgetCents) : { cases: 0, likelyCents: 0, mostCents: 0 };

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title={`${row.employee.name}: history`}
        description="Every change is kept here as a new version, with who made it, why and what changed. An earlier one can be brought back."
        back={{ href: `/admin/ai-team/employees/${id}`, label: row.employee.name }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />
      <Card>
        <ul className="ait-list">
          {versions.map((v) => {
            const state = STATE[v.state] ?? { label: v.state, tone: "neutral" as const };
            const held = TOOLS.filter((t) => !t.always && mayUse(v, t.key));
            return (
              <li key={v.id}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
                  <strong>Version {v.number}</strong>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </div>
                <small>
                  {dateTime(v.createdAt)} · {firstName(v.author) ?? "Someone who has left"}
                </small>
                {v.reason && <small>Why: {v.reason}</small>}
                {!!v.changes?.length && <small>What changed: {v.changes.join(" ")}</small>}
                <Fold summary="What it was then" style={{ marginTop: 8 }}>
                  <dl className="ait-settings" style={{ padding: "0 14px 14px" }}>
                    <dt>Role</dt>
                    <dd>{v.role}</dd>
                    <dt>Duties</dt>
                    <dd>
                      <ul>
                        {v.duties.map((duty, i) => (
                          <li key={i}>{duty}</li>
                        ))}
                      </ul>
                    </dd>
                    <dt>May do and knows</dt>
                    <dd>{held.length ? held.map((t) => lower(t.knows ?? t.label)).join("; ") : "Nothing beyond saying it has finished"}</dd>
                    <dt>Usual limit for one task</dt>
                    <dd>{dollars(v.taskBudgetCents / 100)}</dd>
                  </dl>
                </Fold>
                {mayManage && v.state === "replaced" && (
                  <div className="ait-actions" style={{ marginTop: 8 }}>
                    {tests.cases > 0 && (
                      <ActionButton action={restoreVersionAction} fields={{ id, number: String(v.number), then: "test" }} busy="Starting…" className="pill pill-ghost">
                        {/* The tests would run under this version's own limit for one task. */}
                        Restore, running {testsWords(tests.cases)} first ({estimateWords({ likelyCents: Math.min(tests.likelyCents, tests.cases * v.taskBudgetCents), mostCents: tests.cases * v.taskBudgetCents })})
                      </ActionButton>
                    )}
                    <ActionButton action={restoreVersionAction} fields={{ id, number: String(v.number), then: "skip" }} busy="Restoring…" className="pill pill-ghost">
                      {tests.cases > 0 ? "Restore without testing" : `Restore version ${v.number}`}
                    </ActionButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="ait-facts">
        Restoring brings back a version&apos;s role, duties, abilities and usual limit for one task, as a new version. What it has been taught stays as it is now: that is changed in Training. Its name and its monthly and weekly limits stay too.
      </p>
    </div>
  );
}
