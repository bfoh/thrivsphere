import type { Metadata } from "next";
import { TableWrap } from "@/components/admin/ui";
import { requireCapability } from "@/lib/guard";
import { Section, Empty } from "@/components/admin/RecordUI";
import { aiSpendThisMonth, aiUsageReport } from "@/lib/queries/marketing";
import { LEDGER_FEATURE } from "@/lib/ai-team/config";
import { monthlyBudgetUsd, usd } from "@/lib/ai/budget-rules";
import { h1, lead } from "@/components/admin/marketing/ui";
import { TASKS, isTaskKey } from "@/lib/ai/tasks";

const featureLabel = (f: string) => (isTaskKey(f) ? TASKS[f].label : f === LEDGER_FEATURE ? "AI team (its own limit)" : f);

export const metadata: Metadata = { title: "AI usage", robots: { index: false, follow: false } };

const dt = (v: Date) => v.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What AI help has cost this month, against the limit. The founder's page. */
export default async function AiUsagePage() {
  await requireCapability("analytics:read", { entity: "ai_usage", action: "view", detail: "viewed AI usage" });
  const [spent, report] = await Promise.all([aiSpendThisMonth(), aiUsageReport()]);
  const budget = monthlyBudgetUsd();
  const used = Math.round((spent / budget) * 100);
  const share = Math.min(100, used);
  const on = !!process.env.ANTHROPIC_API_KEY;

  return (
    <div className="adm-page">
      <h1 className="adm-title" style={h1}>AI usage</h1>
      <p style={lead}>
        Every request for AI help is recorded here with what it cost (in US dollars, as the AI companies charge). When this
        month&apos;s spending reaches the limit, AI help pauses until the 1st. What people typed and what the AI wrote are not kept here.
      </p>

      {!on && (
        <div className="card" style={{ padding: "14px 18px", marginBottom: 18, borderLeft: "4px solid var(--gold)", fontSize: 14, lineHeight: 1.55 }}>
          AI help isn&apos;t switched on yet. It needs an Anthropic account owned by the business; its key is then added to the website&apos;s settings.
        </div>
      )}

      <Section title="This month" subtitle={`AI help for the blog and marketing. Limit: ${usd(budget)} a month. The AI team has its own limit, under AI team, Activity and cost.`}>
        <p style={{ margin: "0 0 10px", fontSize: 28, fontWeight: 800, color: "var(--navy)" }}>
          {usd(spent)} <span style={{ fontSize: 14, fontWeight: 600, color: "var(--navy-soft)" }}>spent, {used}% of the limit</span>
        </p>
        <div role="meter" aria-label="Share of this month's AI limit used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} style={{ height: 10, borderRadius: 999, background: "var(--a-canvas)", overflow: "hidden", maxWidth: 480 }}>
          <div style={{ height: "100%", width: `${share}%`, background: share >= 90 ? "var(--a-danger)" : share >= 70 ? "var(--gold)" : "var(--teal)" }} />
        </div>
      </Section>

      <Section title="By feature">
        {report.byFeature.length === 0 ? (
          <Empty>No AI requests this month.</Empty>
        ) : (
          <TableWrap>
          <table className="adm-table">
            <thead>
              <tr>{["Feature", "Requests", "Didn't work", "Cost"].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
            </thead>
            <tbody>
              {report.byFeature.map((f) => (
                <tr key={f.feature}>
                  <td>{featureLabel(f.feature)}</td>
                  <td>{f.requests}</td>
                  <td>{f.failed}</td>
                  <td style={{ fontWeight: 700 }}>{usd(f.usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </TableWrap>
        )}
      </Section>

      <Section title="Latest requests">
        {report.recent.length === 0 ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="adm-table" style={{ minWidth: 720 }}>
              <thead>
                <tr>{["When", "Who", "Feature", "Result", "Tokens in / out", "Cost"].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
              </thead>
              <tbody>
                {report.recent.map(({ row, actorName }) => (
                  <tr key={row.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{dt(row.createdAt)}</td>
                    <td>{actorName ?? "—"}</td>
                    <td>{featureLabel(row.feature)}</td>
                    <td>{row.outcome}</td>
                    <td>{row.inputTokens.toLocaleString("en-GB")} / {row.outputTokens.toLocaleString("en-GB")}{row.images ? ` · ${row.images} image${row.images === 1 ? "" : "s"}` : ""}</td>
                    <td style={{ fontWeight: 700 }}>{usd(row.costMicroUsd / 1_000_000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
