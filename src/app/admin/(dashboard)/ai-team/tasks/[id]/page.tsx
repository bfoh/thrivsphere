import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { runAgainAction, stopTaskAction } from "@/app/actions/ai-team";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { AutoRefresh } from "@/components/admin/ai-team/AutoRefresh";
import { BriefFold, Fold, Said, Steps } from "@/components/admin/ai-team/parts";
import { SaveAsTestForm } from "@/components/admin/ai-team/SaveAsTestForm";
import { Badge, Notice } from "@/components/admin/ui";
import { hideStrangeAddresses } from "@/lib/ai-team/addresses";
import { TRAINING } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState, taskDetail } from "@/lib/ai-team/queries";
import { TOOLS, toolWords } from "@/lib/ai-team/tools/registry";
import { TASK_BADGE, dateTime, maskContacts, reasonWords, spentOf, stepLine, weekday } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team task", robots: { index: false, follow: false } };
/** Running a task again starts it once the page has been sent, which can take a few minutes. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHOWN_CHARS = 8_000;
const KEPT: Record<string, string> = {
  tool_input: "What the AI employee sent",
  tool_result: "What the system answered",
  message: "What the AI employee wrote",
  error: "What the AI provider reported",
};
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** What the AI employee wrote, as against what the system answered. An address in it that leads away from this website is hidden. */
const ITS_OWN = new Set(["tool_input", "message"]);

/**
 * Stored detail as it is shown: laid out if it is structured, contact details hidden, and cut
 * short if it is very long. In what the AI employee itself wrote, a web address that leads away
 * from this website and the trusted sites is hidden too: this is a record to read, and nothing
 * in it should send the reader anywhere.
 */
function shown(body: string, kind: string): string {
  let text = body;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") text = JSON.stringify(parsed, null, 2).replace(/\\n/g, "\n");
  } catch {
    // Plain text: shown as it is.
  }
  const masked = maskContacts(ITS_OWN.has(kind) ? hideStrangeAddresses(text) : text);
  return masked.length > SHOWN_CHARS ? `${masked.slice(0, SHOWN_CHARS)}\n… (cut short here)` : masked;
}

/** One task: how it stands, what it produced, the AI employee's own account, and the log. */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_tasks", entityId: id, detail: "opened an AI team task" });
  const [stop, task] = await Promise.all([stopState(), taskDetail(id, { userId: actor.userId, mayManage: can(actor, "aiteam:manage") })]);
  if (!task) notFound();

  const badge = TASK_BADGE[task.state] ?? { label: task.state, tone: "neutral" as const };
  const why = reasonWords(task.stateReason, task.employee, { filed: !!task.result, fault: task.steps.findLast((step) => step.kind === "error")?.outcome ?? null });
  const tools = toolWords(TOOLS);
  const detailed = task.steps.filter((step) => stepLine(step, tools) || step.kind === "message");

  return (
    <div className="adm-page adm-page--narrow ait-page">
      {!task.ended && <AutoRefresh />}
      <AiTeamHead title={task.title} back={{ href: "/admin/ai-team/tasks", label: "Tasks" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      <p className="ait-facts" style={{ marginTop: -8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        <span>
          Given by {firstName(task.givenBy) ?? "someone who has left"} to {task.employee} · {dateTime(task.createdAt)} · {spentOf(task.costMicroUsd, task.budgetCents)}
        </span>
      </p>

      {task.dryRun && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>
              {task.savedTest ? (
                <>
                  This is a run of a saved test: an earlier task done again to check a change in <Link href="/admin/ai-team/training">Training</Link> before it is used. Nothing it does is filed.
                </>
              ) : (
                <>
                  This is a trial: a task done for real to see how <Link href={`/admin/ai-team/employees/${task.employeeId}`}>{task.employee}</Link> does. Nothing it does is filed. What it would have filed is checked and kept with the task for a
                  limited time.
                </>
              )}
            </span>
          </Notice>
        </div>
      )}

      {task.requests.map((r) => (
        <div key={r.id} style={{ marginTop: 14 }}>
          <Notice tone="warn">
            <span>
              {r.ask} <Link href={`/admin/ai-team/inbox/${r.id}`}>Open it in the inbox</Link>
            </span>
          </Notice>
        </div>
      ))}

      <h2 className="ait-h">Result</h2>
      {!task.ended && <p className="ait-facts">{task.state === "queued" ? "It has not started yet." : "Nothing yet."} This page brings itself up to date while the task runs.</p>}
      {task.stopping && (
        <Notice tone="info">
          <span>Someone has stopped this task. It ends at its next step, usually within a minute or two.</span>
        </Notice>
      )}
      {!task.ended && !task.stopping && can(actor, "aiteam:stop") && (
        <>
          <div className="ait-actions" style={{ marginTop: 12 }}>
            <ActionButton action={stopTaskAction} fields={{ id: task.id }} busy="Stopping…" className="pill pill-ghost">
              Stop this task
            </ActionButton>
          </div>
          <p className="ait-facts" style={{ marginTop: 8 }}>
            Stops this task only. Other tasks carry on and {task.employee} stays switched on. What this task has spent so far still counts{task.savedTest ? ", and a test that is stopped counts as not passed" : ""}.
          </p>
        </>
      )}
      {task.ended && why && (
        <Notice tone={task.state === "stopped" ? "info" : "warn"}>
          <span>{why}</span>
        </Notice>
      )}
      {task.result && (
        <div className="ait-actions" style={{ marginTop: task.ended && why ? 12 : 0 }}>
          <Link className="pill pill-teal" href={task.result.href}>
            {task.result.label}
          </Link>
        </div>
      )}
      {task.state === "done" && task.verifiedDetail && <p className="ait-facts">Checked by the system: {lowerFirst(task.verifiedDetail)}.</p>}
      {task.state === "done" && task.result?.note && <p className="ait-facts">{task.result.note}</p>}
      {task.wouldFile && (
        <Fold summary="The draft it would have filed" style={{ marginTop: 12 }}>
          <div style={{ padding: "0 14px 14px" }}>
            <p style={{ margin: "0 0 6px", fontWeight: 700 }}>{task.wouldFile.title}</p>
            {task.wouldFile.excerpt && <p className="ait-facts" style={{ marginTop: 0 }}>{task.wouldFile.excerpt}</p>}
            <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.6 }}>{maskContacts(task.wouldFile.body)}</div>
            {task.wouldFile.sources.length > 0 && (
              <>
                <p className="ait-facts" style={{ marginBottom: 4 }}>Sources</p>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {task.wouldFile.sources.map((s, i) => (
                    <li key={i} style={{ overflowWrap: "anywhere" }}>
                      {s.title}
                      {s.url ? `: ${s.url}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="ait-facts">Nothing was filed. This is kept with the trial for a limited time.</p>
          </div>
        </Fold>
      )}

      {(task.account || (task.ended && task.steps.some((s) => s.tool === "submit_result" && s.outcome === "ok"))) && (
        <>
          <h2 className="ait-h">{task.employee}&apos;s account</h2>
          {task.account ? <Said by={task.employee} note>{maskContacts(task.account)}</Said> : <p className="ait-facts">Its account is no longer kept.</p>}
        </>
      )}

      {task.withheld && (
        <div style={{ marginTop: 16 }}>
          <Notice tone="info">
            <span>
              This task was handed figures about the business. What it sent and received, and its own account, can be seen only by {firstName(task.givenBy) ?? "the person who gave it"} and the founder.
            </span>
          </Notice>
        </div>
      )}

      <BriefFold brief={task.brief} givenBy={`${firstName(task.givenBy) ?? "Someone who has left"}, ${dateTime(task.createdAt)}`} style={{ marginTop: 24 }} />

      <Fold summary="Step by step" style={{ marginTop: 12 }}>
        <div style={{ padding: "0 14px 14px" }}>
          <Steps steps={task.steps} tools={tools} empty="Nothing has happened yet." />
          {task.content.length > 0 && (
            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: "pointer", fontSize: "var(--fs-base)", fontWeight: 700, color: "var(--a-brand)", minHeight: 44, display: "flex", alignItems: "center" }}>Show what was sent and received</summary>
              <p className="ait-facts">
                Email addresses and phone numbers are hidden, and so is any web address the AI employee wrote that leads away from this website and the trusted sites. This detail is deleted on{" "}
                {weekday(task.content[0].purgeAfter)}.
              </p>
              {detailed.map((step) => {
                const kept = task.content.filter((c) => c.stepId === step.id);
                if (!kept.length) return null;
                const line = stepLine(step, tools);
                return (
                  <div key={step.id} style={{ marginTop: 14 }}>
                    <p style={{ margin: "0 0 6px", fontSize: "var(--fs-base)", fontWeight: 700 }}>{line?.text ?? "The AI employee wrote a message."}</p>
                    {kept.map((c, i) => (
                      <div key={i} style={{ marginTop: 6 }}>
                        <p className="ait-said-by" style={{ margin: "0 0 4px" }}>
                          {KEPT[c.kind] ?? "Kept detail"}
                        </p>
                        <pre className="ait-detail">{shown(c.body, c.kind)}</pre>
                      </div>
                    ))}
                  </div>
                );
              })}
            </details>
          )}
        </div>
      </Fold>

      {task.ended && !task.savedTest && !task.video && can(actor, "aiteam:train") && (
        <Fold summary="Save this task as a test" style={{ marginTop: 12 }}>
          <SaveAsTestForm taskId={task.id} title={task.title} went={task.state === "done" ? "well" : "wrong"} phraseMax={TRAINING.phrase} titleMax={TRAINING.title} />
        </Fold>
      )}

      {task.ended && !task.dryRun && !task.video && can(actor, "aiteam:assign") && !stop.stopped && task.employeeStatus === "on" && (
        <div className="ait-actions" style={{ marginTop: 24 }}>
          <ActionButton action={runAgainAction} fields={{ id: task.id }} busy="Starting…" className="pill pill-ghost">
            Run again
          </ActionButton>
        </div>
      )}
    </div>
  );
}
