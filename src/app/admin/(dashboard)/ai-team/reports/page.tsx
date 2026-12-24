import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, TableWrap } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { REPORTS_SHOWN, reportList } from "@/lib/ai-team/report-page";
import { dateTime, maskContacts } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team reports", robots: { index: false, follow: false } };

/**
 * Every report an AI employee has filed, newest first: findings on the public pages, and
 * summaries of the business. A summary's title is shown only to the people who may open it.
 */
export default async function ReportsPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_reports", detail: "opened the AI team's reports" });
  const [stop, all] = await Promise.all([stopState(), reportList({ userId: actor.userId, mayManage: can(actor, "aiteam:manage") })]);
  const reports = all.slice(0, REPORTS_SHOWN);

  return (
    <div className="adm-page ait-page">
      <AiTeamHead
        title="Reports"
        description="What your AI employees have filed for a person to read: findings on the website's pages, and summaries of the business. Nothing in a report changes anything."
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {reports.length === 0 ? (
        <Empty>No reports yet. An AI employee that checks pages or writes summaries files its report here when a task is done.</Empty>
      ) : (
        <>
          <TableWrap>
            <table className="adm-table" data-stack>
              <thead>
                <tr>
                  {["Report", "Kind", "AI employee", "Written for", "When", "Opened"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => {
                  const forWhom = r.mine ? "You" : (firstName(r.forName) ?? "Someone who has left");
                  return (
                    <tr key={r.id}>
                      <td data-label="Report">
                        {r.mayRead ? <Link href={`/admin/ai-team/reports/${r.id}`}>{maskContacts(r.title ?? "Report")}</Link> : <span>{r.kind === "summary" ? "A summary of the business." : "A report written with the business's figures."} Only the person it was written for and the founder can open it.</span>}
                      </td>
                      <td data-label="Kind">
                        <Badge tone="info">{r.kind === "summary" ? "Summary" : "Findings"}</Badge>
                      </td>
                      <td data-label="AI employee">{r.employee}</td>
                      <td data-label="Written for">{forWhom}</td>
                      <td data-label="When">{dateTime(r.createdAt)}</td>
                      <td data-label="Opened">{r.readAt ? dateTime(r.readAt) : r.mine ? <Badge tone="warn">Not opened yet</Badge> : "Not yet"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          {all.length > REPORTS_SHOWN && <p className="ait-facts">The newest {REPORTS_SHOWN} are shown. An older report can still be opened from its task.</p>}
        </>
      )}
    </div>
  );
}
