import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Said } from "@/components/admin/ai-team/parts";
import { Badge, Card, Notice } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { markReportRead, reportView } from "@/lib/ai-team/report-page";
import { filled } from "@/lib/ai-team/reports";
import { PUBLIC_PAGES, SITE_ORIGIN } from "@/lib/ai-team/tools/public-pages";
import { dateTime, maskContacts } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team report", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labelled = { margin: 0, display: "grid", gap: 14 } as const;

/** A public page as a link that opens the page itself, in a new tab. Only a page on our own list becomes a link. */
function PageLink({ path }: { path: string }) {
  const page = PUBLIC_PAGES.find((p) => p.path === path);
  if (!page) return <span>{path}</span>;
  return (
    <a href={`${SITE_ORIGIN}${page.path}`} target="_blank" rel="noreferrer">
      {page.title} ({page.path})
    </a>
  );
}

/**
 * One report an AI employee filed: findings on the public pages, or a summary of the business.
 *
 * What the system vouches for and what the AI employee wrote are kept apart on the page. A quoted
 * passage and a rule are the website's and the rule book's own words, checked by code. A figure is
 * the system's own. A suggested rewording and the summary's text are the AI employee's, and are
 * shown as such.
 */
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_reports", entityId: id, detail: "opened an AI team report" });
  const [stop, report] = await Promise.all([stopState(), reportView(id)]);
  if (!report) notFound();

  const forWhom = report.forUser === actor.userId ? "you" : (firstName(report.forName) ?? "someone who has left");
  // A summary holds the business's figures. It is for the person who asked for it, and for whoever runs the AI team.
  const mayRead = !report.figures || report.forUser === actor.userId || can(actor, "aiteam:manage");
  if (mayRead && !report.trial && report.forUser === actor.userId && !report.readAt) await markReportRead(report.id, actor.userId, new Date());

  const body = report.body;
  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title={report.kind === "summary" ? "Summary" : "Findings"}
        back={{ href: `/admin/ai-team/tasks/${report.taskId}`, label: "The task" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      <p className="ait-facts" style={{ marginTop: -8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Badge tone={report.trial ? "neutral" : "info"}>{report.trial ? "Trial" : "Filed"}</Badge>
        <span>
          {mayRead && <>“{maskContacts(report.title)}”, written</>}
          {!mayRead && <>Written</>} by {report.employee}, an AI employee, for {forWhom} · {dateTime(report.createdAt)}
        </span>
      </p>

      {report.trial && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>This comes from a trial. It was checked in the same way as a real one and kept with the trial. Nothing was filed.</span>
          </Notice>
        </div>
      )}

      {!mayRead && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>
              {report.kind === "summary" ? `This summary was written for ${forWhom}. It holds figures about the business` : `This report was written for ${forWhom}, in a task that was given figures about the business`}, so only the person it was written for and the founder can open it.
            </span>
          </Notice>
        </div>
      )}

      {mayRead && body.kind === "findings" && (
        <>
          <h2 className="ait-h">What it found</h2>
          <p className="ait-facts">
            {body.pagesChecked.length === 1 ? "Page checked: " : `${body.pagesChecked.length} pages checked: `}
            {body.pagesChecked.map((path, i) => (
              <span key={path}>
                {i > 0 && ", "}
                <PageLink path={path} />
              </span>
            ))}
            . Nothing on the website has been changed.
          </p>

          {body.findings.length === 0 && (
            <div style={{ marginTop: 14 }}>
              <Notice tone="info">
                <span>{report.employee} found nothing on {body.pagesChecked.length === 1 ? "this page" : "these pages"} that breaks a rule. That is its reading, not a guarantee.</span>
              </Notice>
            </div>
          )}

          {body.findings.map((f, i) => (
            <Card key={i} title={`Finding ${i + 1} of ${body.findings.length}`} style={{ marginTop: 14 }}>
              <dl className="ait-exact" style={labelled}>
                <div>
                  <dt>Page</dt>
                  <dd>
                    <PageLink path={f.page} />
                  </dd>
                </div>
                <div>
                  <dt>What the page says</dt>
                  <dd>
                    <blockquote className="ait-quote" style={{ marginTop: 6 }}>
                      <p>{f.passage}</p>
                      <footer>The system checked that these words were on the page when it was read.</footer>
                    </blockquote>
                  </dd>
                </div>
                <div>
                  <dt>The rule</dt>
                  <dd>{f.rule}</dd>
                </div>
                <div>
                  <dt>Suggested rewording</dt>
                  <dd style={{ marginTop: 6 }}>
                    <Said by={report.employee} note>
                      {maskContacts(f.suggestion)}
                    </Said>
                  </dd>
                </div>
              </dl>
            </Card>
          ))}
        </>
      )}

      {mayRead && body.kind === "summary" && (
        <>
          <h2 className="ait-h">What it says</h2>
          <p className="ait-facts">The words are {report.employee}&apos;s. Every figure, month and date in them was put in by the system from its own totals.</p>

          {body.sections.map((s, i) => (
            <div key={i} style={{ marginTop: 16 }}>
              <h3 style={{ margin: "0 0 6px", fontSize: "var(--fs-base)", fontWeight: 800, color: "var(--a-text)" }}>{maskContacts(filled(s.heading, body.figures))}</h3>
              <Said by={report.employee}>{maskContacts(filled(s.text, body.figures))}</Said>
            </div>
          ))}

          <h2 className="ait-h">The figures in it</h2>
          <p className="ait-facts" style={{ marginTop: -4 }}>
            Each is the system&apos;s own total, as it stood when this was {report.trial ? "written" : "filed"}. None was typed by {report.employee}.
          </p>
          <ul className="ait-list" style={{ marginTop: 6 }}>
            {Object.entries(body.figures).map(([key, f]) => (
              <li key={key}>
                <strong>{f.value}</strong> · {f.label}
                <small>{f.source}</small>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="ait-actions" style={{ marginTop: 24 }}>
        <Link className="pill pill-ghost" href={`/admin/ai-team/tasks/${report.taskId}`}>
          Open the task
        </Link>
      </div>
    </div>
  );
}
