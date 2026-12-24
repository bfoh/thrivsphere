import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { AnswerForm } from "@/components/admin/ai-team/AnswerForm";
import { BriefFold, Said, Steps } from "@/components/admin/ai-team/parts";
import { Notice } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { inboxItem, stopState } from "@/lib/ai-team/queries";
import { answerMeans } from "@/lib/ai-team/requests";
import { TOOLS, toolWords } from "@/lib/ai-team/tools/registry";
import { dateTime, ifNoAnswerLine, requestTitle } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team inbox", robots: { index: false, follow: false } };
/** Answering moves the task on once the page has been sent, which can take a few minutes. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENDED: Record<string, string> = { expired: "Nobody answered in time, so the task stopped.", cancelled: "Withdrawn: the task ended before this was answered." };

/** One inbox item: what is asked first, then what the task has done, then the answer. */
export default async function InboxItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_requests", entityId: id, detail: "opened an AI team inbox item" });
  const [stop, item] = await Promise.all([stopState(), inboxItem(id)]);
  if (!item) notFound();

  const fromSystem = item.raisedBy === "system";
  const open = item.state === "open";
  const mayAnswer = can(actor, "aiteam:answer");
  const chosen = item.options[Number((item.answer as { choice?: unknown } | null)?.choice)];

  return (
    <div className={`adm-page adm-page--narrow ait-page${open && mayAnswer ? " ait-page--bar" : ""}`}>
      <AiTeamHead
        title={requestTitle(item, item.employee)}
        description={
          item.taskId && (
            <>
              About the task <Link href={`/admin/ai-team/tasks/${item.taskId}`}>{item.taskTitle}</Link>
            </>
          )
        }
        back={{ href: "/admin/ai-team/inbox", label: "Inbox" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {fromSystem ? <p style={{ margin: 0, fontSize: "var(--fs-md)", lineHeight: 1.5 }}>{item.ask}</p> : <Said by={item.employee}>{item.ask}</Said>}

      {item.taskId && (
        <>
          <h2 className="ait-h">What it has done so far</h2>
          <Steps steps={item.steps} tools={toolWords(TOOLS)} empty="Nothing yet." />
          {item.brief && <BriefFold brief={item.brief} style={{ marginTop: 16 }} />}
        </>
      )}

      {open ? (
        mayAnswer && <AnswerForm id={item.id} options={item.options.map((o) => o.label)} recommended={item.recommended} note={ifNoAnswerLine(item)} from={fromSystem ? null : item.employee} />
      ) : (
        <div style={{ marginTop: 24 }}>
          <Notice tone="info">
            <span>
              {item.state === "answered"
                ? `${chosen ? `Answered: “${chosen.label}”` : "Marked as read"}${item.answeredBy ? ` by ${firstName(item.answeredBy)}` : ""}${item.answeredAt ? `, ${dateTime(item.answeredAt)}` : ""}.${
                    chosen ? (answerMeans(item) === "continue" ? " The task carried on." : " The task was stopped.") : ""
                  }`
                : (ENDED[item.state] ?? "This is closed.")}
            </span>
          </Notice>
        </div>
      )}
    </div>
  );
}
