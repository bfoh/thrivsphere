import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { ColumnChart } from "@/components/admin/ColumnChart";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, Card, TableWrap, Tabs } from "@/components/admin/ui";
import { getDb } from "@/db";
import { activity, costTable, weeklySpend } from "@/lib/ai-team/activity";
import { activityLine, weekFullLabel, weekLabel } from "@/lib/ai-team/activity-lines";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { spendLevel } from "@/lib/ai-team/rules";
import { teamSpend } from "@/lib/ai-team/spend";
import { TOOLS, toolWords } from "@/lib/ai-team/tools/registry";
import { dateTime, dollars, employeeBadge, spentOf } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "AI team activity and cost", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/activity";
const WEEKS = 12;
const SHOWN = 150;

/** Millionths of a dollar as "$1.42". */
const money = (microUsd: number) => dollars(Math.round(microUsd / 10_000) / 100);
const percent = (microUsd: number, limitCents: number) => Math.min(100, Math.round((microUsd / (limitCents * 10_000 || 1)) * 100));

/** A spending limit as a bar: plain until 80%, then the warning colour, then the colour for a limit that is reached. */
function Meter({ microUsd, limitCents, of }: { microUsd: number; limitCents: number; of: string }) {
  const level = spendLevel(microUsd, limitCents);
  const used = percent(microUsd, limitCents);
  return (
    <div className="ait-meter" data-level={level === "ok" ? undefined : level} role="img" aria-label={`${used}% of ${of} used`}>
      <span style={{ width: `${used}%` }} />
    </div>
  );
}

/** What the AI team cost, by AI employee and by week, and the log of what it and the people working with it did. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_usage", detail: "opened the AI team's activity and cost" });
  const { who } = await searchParams;
  const db = getDb();
  const now = new Date();
  const [stop, spend, rows, weeks] = await Promise.all([stopState(), teamSpend(db, now), costTable(db, now), weeklySpend(db, now, WEEKS)]);
  // A filter that names nobody on the team is ignored: the list then shows everyone.
  const chosen = who && UUID.test(who) ? rows.find((row) => row.id === who) : undefined;
  const entries = await activity(db, { employeeId: chosen?.id, limit: SHOWN });
  const words = toolWords(TOOLS);
  const lines = entries.flatMap((entry) => {
    const line = activityLine(entry, words);
    return line ? [{ ...entry, ...line }] : [];
  });
  const anySpend = weeks.some((week) => week.microUsd > 0);

  return (
    <div className="adm-page ait-page">
      <AiTeamHead
        title="Activity and cost"
        description="What your AI employees cost, and what they and the people working with them did."
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      <h2 className="ait-h" style={{ marginTop: 0 }}>
        Cost this month
      </h2>
      <Card>
        <Meter microUsd={spend.spentMicroUsd} limitCents={spend.capCents} of="the AI team's spending limit for this month" />
        <p className="ait-card-line">
          <small>The whole AI team: {spentOf(spend.spentMicroUsd, spend.capCents)} this month</small>
        </p>
        {spend.level !== "ok" && (
          <p className="ait-facts">{spend.level === "stop" ? "The limit is reached. No new tasks will start until next month." : "Most of this month's limit is used. At the limit, no new tasks start until next month."}</p>
        )}
      </Card>

      <h2 className="ait-h">Cost by AI employee</h2>
      {rows.length === 0 ? (
        <Empty>You have no AI employees yet.</Empty>
      ) : (
        <>
          <TableWrap>
            <table className="adm-table" data-stack>
              <thead>
                <tr>
                  {["AI employee", "Tasks given", "Finished and checked", "Spent this month", "Spent in all", "Cost of a finished task"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const badge = employeeBadge({ status: row.status, waiting: 0, working: 0 });
                  return (
                    <tr key={row.id}>
                      <td data-label="AI employee">
                        <Link href={`/admin/ai-team/employees/${row.id}`}>{row.name}</Link>
                        {row.status !== "on" && (
                          <>
                            {" "}
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                          </>
                        )}
                      </td>
                      <td data-label="Tasks given">{row.given}</td>
                      <td data-label="Finished and checked">{row.done}</td>
                      <td data-label="Spent this month">
                        <div style={{ minWidth: 110 }}>
                          {spentOf(row.monthMicroUsd, row.monthlyBudgetCents)}
                          <Meter microUsd={row.monthMicroUsd} limitCents={row.monthlyBudgetCents} of={`${row.name}'s spending limit for this month`} />
                        </div>
                      </td>
                      <td data-label="Spent in all">{money(row.allMicroUsd)}</td>
                      <td data-label="Cost of a finished task">{row.eachMicroUsd === null ? "–" : `${money(row.eachMicroUsd)} on average`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <p className="ait-facts">These are counts, not a grade. Spending includes trials and test runs, which are paid for like any task. The task counts leave them out.</p>
        </>
      )}

      <h2 className="ait-h">Spending by week</h2>
      {anySpend ? (
        <Card>
          <ColumnChart
            label={`What the AI team spent each week, last ${WEEKS} weeks`}
            series={["Spent"]}
            format={money}
            columns={weeks.map((week, i) => ({ key: week.key, label: weekLabel(week.key), fullLabel: weekFullLabel(week.key), values: [week.microUsd], current: i === weeks.length - 1 }))}
          />
        </Card>
      ) : (
        <Empty>Nothing has been spent in the last {WEEKS} weeks.</Empty>
      )}

      <h2 className="ait-h" id="activity">
        Activity
      </h2>
      <p className="ait-sub">
        What AI employees did and tried, and what people did in this area. A line for a person says what they set out to do: if the system then turned it down, the page they were on said why. The words are the system&apos;s own, never an AI
        employee&apos;s.
      </p>
      {rows.length > 1 && (
        <div style={{ margin: "4px 0 16px" }}>
          <Tabs
            label="Whose activity"
            items={[{ label: "Everyone", href: `${BASE}#activity`, active: !chosen }, ...rows.map((row) => ({ label: row.name, href: `${BASE}?who=${row.id}#activity`, active: chosen?.id === row.id }))]}
          />
        </div>
      )}
      {lines.length === 0 ? (
        <Empty>{chosen ? `Nothing is recorded for ${chosen.name} yet.` : "Nothing has happened yet."}</Empty>
      ) : (
        <>
          <Card>
            <ul className="ait-list">
              {lines.map((line) => (
                <li key={line.id}>
                  {line.text}
                  {line.outcome === "refused" && (
                    <>
                      {" "}
                      <Badge tone="warn">Did not go through</Badge>
                    </>
                  )}
                  {line.taskId && (
                    <>
                      {" "}
                      <Link href={`/admin/ai-team/tasks/${line.taskId}`}>{line.taskTitle}</Link>
                    </>
                  )}
                  <small>{dateTime(line.at)}</small>
                </li>
              ))}
            </ul>
          </Card>
          <p className="ait-facts">
            {entries.length === SHOWN ? `The latest ${SHOWN} entries of the log. ` : ""}
            Each line is written by the system from fixed words. Looking at a page is not listed here.
          </p>
        </>
      )}
    </div>
  );
}
