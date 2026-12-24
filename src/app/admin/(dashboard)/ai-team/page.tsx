import type { Metadata } from "next";
import Link from "next/link";
import { setStatusAction } from "@/app/actions/ai-employees";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { InboxRows } from "@/components/admin/ai-team/parts";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, Card, Notice, Stat, Stats } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { unreadReports } from "@/lib/ai-team/report-page";
import { employeeCards, inbox, monthFigures, starters, stopState, teamOverview } from "@/lib/ai-team/queries";
import { spendLevel } from "@/lib/ai-team/rules";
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
  const [stop, overview, cards, figures, waiting, founders, unread] = await Promise.all([stopState(), teamOverview(), employeeCards(), monthFigures(), inbox("waiting", { userId: actor.userId, mayManage: can(actor, "aiteam:manage") }, SHOWN), starters(), unreadReports(actor.userId)]);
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
        description={
          <>
            AI employees prepare drafts, checks and reports. A person approves anything before it is used. <Link href="/admin/ai-team/guide">How to work with the AI team</Link>
          </>
        }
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
              <Link className="pill pill-teal" href="/admin/ai-team/employees/new">
                Hire your first AI employee
              </Link>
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

          {unread.length > 0 && (
            <>
              <h2 className="ait-h">Reports for you</h2>
              <Card>
                <ul className="ait-list">
                  {unread.map((r) => (
                    <li key={r.id}>
                      <Link href={`/admin/ai-team/reports/${r.id}`}>{r.title}</Link> <Badge tone="info">{r.kind === "summary" ? "Summary" : "Findings"}</Badge>
                      <small>
                        {r.employee} · {agoWords(r.createdAt, now)} · Not opened yet
                      </small>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )}

          <h2 className="ait-h">Your AI employees</h2>
          <div className="ait-cards">
            {cards.map((e) => (
              <Employee key={e.id} e={e} now={now} mayManage={mayManage} mayAssign={mayAssign} onlyFounder={onlyFounder("switch it on")} />
            ))}
          </div>
          <div className="ait-actions">
            {mayManage ? (
              <Link className="pill pill-ghost" href="/admin/ai-team/employees/new">
                Hire an AI employee
              </Link>
            ) : (
              <p className="ait-facts">{onlyFounder("hire an AI employee")}</p>
            )}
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
  const { makesVideos } = e;
  return (
    <Card title={<Link href={`/admin/ai-team/employees/${e.id}`}>{e.name}</Link>} actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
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
              <ActionButton action={setStatusAction} fields={{ id: e.id, to: "on" }} busy="Switching on…">
                Switch on
              </ActionButton>
              <p className="ait-facts">{makesVideos ? "Once it is on, approving a script on the Videos page gives it the work. Each video spends money, up to the limit shown before you approve." : "Once it is on, it can be given tasks. Each task spends money, up to the limit set for that task."}</p>
            </div>
          ) : (
            <p className="ait-facts">It cannot be given tasks until it is switched on. {onlyFounder}</p>
          )}
        </div>
      )}
      <div className="ait-actions">
        {e.status === "on" && mayAssign && (
          <Link className="pill pill-teal" href={makesVideos ? "/admin/ai-team/videos/new" : `/admin/ai-team/tasks/new?who=${e.id}`}>
            {makesVideos ? "Write a script" : "Give a task"}
          </Link>
        )}
        <Link className="pill pill-ghost" href={`/admin/ai-team/employees/${e.id}`}>
          Open
        </Link>
      </div>
    </Card>
  );
}
