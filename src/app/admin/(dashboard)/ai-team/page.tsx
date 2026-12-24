import type { Metadata } from "next";
import Link from "next/link";
import { hireFromTemplateAction, switchOnAction } from "@/app/actions/ai-team";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { InboxRows } from "@/components/admin/ai-team/parts";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, Card, Notice, Stat, Stats } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { employeeCards, inbox, monthFigures, starters, stopState, teamOverview } from "@/lib/ai-team/queries";
import { spendLevel } from "@/lib/ai-team/rules";
import { CONTENT_ASSISTANT } from "@/lib/ai-team/templates";
import { TASK_BADGE, agoWords, employeeBadge, onlyCan, spentOf } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team", robots: { index: false, follow: false } };

const SHOWN = 5;
type EmployeeCard = Awaited<ReturnType<typeof employeeCards>>[number];

/**
 * The AI team: AI employees that prepare drafts, checks and reports for a person to approve.
 * Switched off unless the developer has turned it on, in which case this page does not exist.
 */
export default async function AiTeamPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", detail: "opened the AI team" });
  const [stop, overview, cards, figures, waiting, founders] = await Promise.all([stopState(), teamOverview(), employeeCards(), monthFigures(), inbox("waiting", SHOWN), starters()]);
  const { spend } = overview;
  const spent = spentOf(spend.spentMicroUsd, spend.capCents);
  const mayManage = can(actor, "aiteam:manage");
  const mayAssign = can(actor, "aiteam:assign") && !stop.stopped;
  const onlyFounder = (does: string) => onlyCan(founders.map((f) => f.displayName), mayManage, does);
  const now = new Date();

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

      {cards.length === 0 ? (
        <>
          <Empty>You have no AI employees yet. A content assistant is a good first hire: it drafts blog posts from your brief and files them for review.</Empty>
          <div className="ait-actions">
            {mayManage ? (
              <ActionButton action={hireFromTemplateAction} fields={{ template: CONTENT_ASSISTANT.key }} busy="Hiring…">
                Hire your first AI employee
              </ActionButton>
            ) : (
              <p className="ait-facts">{onlyFounder("hire one")}</p>
            )}
          </div>
        </>
      ) : (
        <>
          <h2 className="ait-h" style={{ marginTop: 0 }}>
            Waiting for you
          </h2>
          {waiting.length === 0 ? (
            <Empty>Nothing is waiting for you.</Empty>
          ) : (
            <>
              <InboxRows rows={waiting} now={now} />
              {figures.waiting > waiting.length && (
                <p className="ait-facts">
                  <Link href="/admin/ai-team/inbox">See all ({figures.waiting})</Link>
                </p>
              )}
            </>
          )}

          <h2 className="ait-h">Your AI employees</h2>
          <div className="ait-cards">
            {cards.map((e) => (
              <Employee key={e.id} e={e} now={now} mayManage={mayManage} mayAssign={mayAssign} onlyFounder={onlyFounder("switch it on")} />
            ))}
          </div>

          <h2 className="ait-h">This month</h2>
          <Stats>
            <Stat label="Spent" value={spent} hint="of the AI team's monthly limit" />
            <Stat label="Tasks finished" value={figures.finished} href="/admin/ai-team/tasks" />
            <Stat label="Waiting for you" value={figures.waiting} href="/admin/ai-team/inbox" />
          </Stats>
        </>
      )}
    </div>
  );
}

function Employee({ e, now, mayManage, mayAssign, onlyFounder }: { e: EmployeeCard; now: Date; mayManage: boolean; mayAssign: boolean; onlyFounder: string }) {
  const badge = employeeBadge(e);
  const level = spendLevel(e.spentMicroUsd, e.monthlyBudgetCents);
  const used = Math.min(100, Math.round((e.spentMicroUsd / (e.monthlyBudgetCents * 10_000 || 1)) * 100));
  const owner = firstName(e.owner);
  return (
    <Card title={e.name} actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      {e.role && <p className="ait-card-line">{e.role}</p>}
      {owner && (
        <p className="ait-card-line">
          <small>Looked after by {owner}</small>
        </p>
      )}
      {e.may.length > 0 && (
        <p className="ait-card-line">
          <small>May: {e.may.join(", ")}</small>
        </p>
      )}
      <div className="ait-meter" data-level={level === "ok" ? undefined : level} role="img" aria-label={`${used}% of this month's spending limit used`}>
        <span style={{ width: `${used}%` }} />
      </div>
      <p className="ait-card-line">
        <small>{spentOf(e.spentMicroUsd, e.monthlyBudgetCents)} this month</small>
      </p>
      {e.last && (
        <p className="ait-card-line">
          <small>
            Last task: <Link href={`/admin/ai-team/tasks/${e.last.id}`}>{e.last.title}</Link> · {TASK_BADGE[e.last.state]?.label ?? e.last.state}
            {e.last.finishedAt && `, ${agoWords(e.last.finishedAt, now)}`}
          </small>
        </p>
      )}

      {e.status === "draft" && (
        <div className="ait-actions">
          {mayManage ? (
            <div>
              <ActionButton action={switchOnAction} fields={{ id: e.id }} busy="Switching on…">
                Switch on
              </ActionButton>
              <p className="ait-facts">Once it is on, it can be given tasks. Each task spends money, up to the limit set for that task.</p>
            </div>
          ) : (
            <p className="ait-facts">It cannot be given tasks until it is switched on. {onlyFounder}</p>
          )}
        </div>
      )}
      {e.status === "on" && mayAssign && (
        <div className="ait-actions">
          <Link className="pill pill-teal" href={`/admin/ai-team/tasks/new?who=${e.id}`}>
            Give a task
          </Link>
        </div>
      )}
    </Card>
  );
}
