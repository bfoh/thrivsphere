import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { AnswerForm } from "@/components/admin/ai-team/AnswerForm";
import { BriefFold, Said, Steps } from "@/components/admin/ai-team/parts";
import { Notice } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { inboxItem, stopState } from "@/lib/ai-team/queries";
import { getDb } from "@/db";
import { handedInBy } from "@/lib/ai-team/media/posts";
import { TRAINING } from "@/lib/ai-team/config";
import { OWN_ANSWER_MAX, answerMeans, answerWords } from "@/lib/ai-team/requests";
import { TOOLS, toolWords } from "@/lib/ai-team/tools/registry";
import { dateTime, ifNoAnswerLine, requestTitle } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team inbox", robots: { index: false, follow: false } };
/** Answering moves the task on once the page has been sent, which can take a few minutes. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What was done about a failed saved test, as recorded with the decision once it was carried out. */
const DECIDED: Record<string, string> = {
  in_use: " The change was put into use.",
  left_out: " It was left out of use.",
  overtaken: " A newer change had already taken its place, so nothing was put into use.",
};
const ENDED: Record<string, string> = { expired: "Nobody answered in time, so the task stopped.", cancelled: "Withdrawn: the task ended before this was answered." };

/** One inbox item: what is asked first, then what the task has done, then the answer. */
export default async function InboxItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_requests", entityId: id, detail: "opened an AI team inbox item" });
  const [stop, item] = await Promise.all([stopState(), inboxItem(id, { userId: actor.userId, mayManage: can(actor, "aiteam:manage") })]);
  if (!item) notFound();

  // Whoever decides about more money should know what they already have.
  const handedIn = item.taskId && item.state === "open" && item.trigger === "budget_reached" ? await handedInBy(getDb(), item.taskId) : null;

  const fromSystem = item.raisedBy === "system";
  const open = item.state === "open";
  // What to do about a failed saved test is a training decision, which is the founder's.
  const decides = item.trigger === "tests_failed";
  // An AI employee's question about a task that was given business figures is for the person who gave the task and the founder.
  const mayAnswer = !item.withheld && can(actor, decides ? "aiteam:train" : "aiteam:answer");
  const said = answerWords(item);
  // What followed from the answer, for an item that asked something.
  const followed =
    item.trigger === "tests_failed"
      ? (DECIDED[String(item.answer?.did ?? "")] ?? " That is being carried out.")
      : answerMeans(item) === "continue"
        ? " The task carried on."
        : " The task was stopped.";

  return (
    <div className={`adm-page adm-page--narrow ait-page${open && mayAnswer ? " ait-page--bar" : ""}`}>
      <AiTeamHead
        title={requestTitle(item, item.employee)}
        description={
          item.taskId ? (
            <>
              About the task <Link href={`/admin/ai-team/tasks/${item.taskId}`}>{item.taskTitle}</Link>
            </>
          ) : (
            // Raised with no task: it is about the AI employee itself, such as a regular duty that did not start.
            <>
              About <Link href={`/admin/ai-team/employees/${item.employeeId}${item.trigger.startsWith("duty_not_started") ? "#duties" : ""}`}>{item.employee}</Link>
            </>
          )
        }
        back={{ href: "/admin/ai-team/inbox", label: "Inbox" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {fromSystem || item.withheld ? <p style={{ margin: 0, fontSize: "var(--fs-md)", lineHeight: 1.5 }}>{item.ask}</p> : <Said by={item.employee}>{item.ask}</Said>}
      {handedIn && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>
              It has already handed in a video that passed the checks on the file. <Link href={`/admin/ai-team/videos/${handedIn.postId}`}>Watch it first</Link>. If you stop the task, that video is kept.
            </span>
          </Notice>
        </div>
      )}
      {item.forDeveloper && <p className="ait-facts">This is on the developer’s list.</p>}

      {!fromSystem && item.tried && (
        <>
          <h2 className="ait-h">What it tried first</h2>
          <Said by={item.employee} note>
            {item.tried}
          </Said>
        </>
      )}

      {item.taskId && (
        <>
          <h2 className="ait-h">What it has done so far</h2>
          <Steps steps={item.steps} tools={toolWords(TOOLS)} empty="Nothing yet." />
          {item.brief && <BriefFold brief={item.brief} style={{ marginTop: 16 }} />}
        </>
      )}

      {open && decides && !mayAnswer && <p className="ait-facts">Only the founder can decide this.</p>}
      {open ? (
        mayAnswer && (
          <AnswerForm
            id={item.id}
            options={item.options.map((o) => o.label)}
            recommended={item.recommended}
            note={ifNoAnswerLine(item)}
            from={fromSystem ? null : item.employee}
            ownMax={OWN_ANSWER_MAX}
            ruleMax={TRAINING.rule}
          />
        )
      ) : (
        <div style={{ marginTop: 24 }}>
          <Notice tone="info">
            <span>
              {item.state === "answered"
                ? `${item.withheld ? "Answered" : said ? `Answered: “${said}”` : "Marked as read"}${item.answeredBy ? ` by ${firstName(item.answeredBy)}` : ""}${item.answeredAt ? `, ${dateTime(item.answeredAt)}` : ""}.${said ? followed : ""}`
                : (ENDED[item.state] ?? "This is closed.")}
            </span>
          </Notice>
        </div>
      )}
    </div>
  );
}
