import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { refuseLessonAction, restoreLessonAction, retireLessonAction } from "@/app/actions/ai-training";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { LessonForm } from "@/components/admin/ai-team/LessonForm";
import { Fold, Said } from "@/components/admin/ai-team/parts";
import { SavedTests, testsWords } from "@/components/admin/ai-team/training";
import { Badge, Notice } from "@/components/admin/ui";
import { TRAINING } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { lessonDetail } from "@/lib/ai-team/training/queries";
import { LESSON_BADGE, LESSON_KIND_HELP, LESSON_STATE_BADGE, dateTime, estimateWords, lessonOrigin } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team training", robots: { index: false, follow: false } };
/** A decision here can start saved tests once the page has been sent, which can take a few minutes. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/training";
const DONE: Record<string, string> = { added: "Added as a proposal. Nothing changes until it is accepted.", changed: "The new wording is saved.", retired: "Retired.", restored: "Restored." };
const THEN: Record<string, string> = {
  tests: "The saved tests are running now. It comes into use when they pass, and the inbox will say either way.",
  live: "It applies from the next task.",
  held: "An AI employee could not be brought up to date: see Training.",
};

/** One fact, rule or method: where it came from, its wording, the decision, and every wording it has had. */
export default async function LessonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; then?: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_lessons", entityId: id, detail: "opened something the AI team is taught" });
  const [{ done, then }, stop, lesson] = await Promise.all([searchParams, stopState(), lessonDetail(id, { userId: actor.userId, mayManage: can(actor, "aiteam:manage") })]);
  if (!lesson) notFound();

  const mayTrain = can(actor, "aiteam:train");
  const kind = LESSON_BADGE[lesson.kind] ?? { label: lesson.kind, tone: "neutral" as const };
  const state = LESSON_STATE_BADGE[lesson.state] ?? { label: lesson.state, tone: "neutral" as const };
  const byAi = lesson.proposedBy === "ai_employee";
  const tests = { cases: lesson.tests.cases, cost: estimateWords(lesson.tests) };
  const form = { lesson, employees: lesson.everyone, kindHelp: LESSON_KIND_HELP, max: TRAINING, tests };
  const said = done && DONE[done] ? [DONE[done], done === "added" ? "" : (THEN[then ?? ""] ?? "")].filter(Boolean).join(" ") : null;
  /** Retire or restore: with the saved tests run first, or without. */
  const twoWays = (action: typeof retireLessonAction, verb: string, fields: Record<string, string>) =>
    tests.cases > 0 ? (
      <>
        <div className="ait-actions">
          <ActionButton action={action} fields={{ ...fields, then: "test" }} busy="Starting…">
            {verb} and run {testsWords(tests.cases)}
          </ActionButton>
          <ActionButton action={action} fields={{ ...fields, then: "skip" }} busy="Saving…" className="pill pill-ghost">
            {verb} without testing
          </ActionButton>
        </div>
        <p className="ait-facts">Running {testsWords(tests.cases)} costs {tests.cost}. Without testing, the change applies from the next task, and that choice is recorded.</p>
      </>
    ) : (
      <div className="ait-actions">
        <ActionButton action={action} fields={{ ...fields, then: "skip" }} busy="Saving…" className="pill pill-ghost">
          {verb}
        </ActionButton>
      </div>
    );

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title={lesson.title} back={{ href: BASE, label: "Training" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      <p className="ait-facts" style={{ marginTop: -8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Badge tone={kind.tone}>{kind.label}</Badge>
        <Badge tone={state.tone}>{state.label}</Badge>
        <span>For {lesson.employee ?? "every AI employee"}</span>
      </p>

      {said && (
        <div style={{ marginTop: 14 }}>
          <Notice tone={then === "held" ? "warn" : "ok"} live>
            <span>{said}</span>
          </Notice>
        </div>
      )}

      <h2 className="ait-h">Where this came from</h2>
      <p className="ait-facts" style={{ marginTop: 0 }}>
        {lessonOrigin(lesson, actor.userId)}.
      </p>
      {lesson.withheld && <p className="ait-facts">It came from a task that was given figures about the business, so the answer it was taken from is shown only to the person who gave the task and the founder.</p>}
      {lesson.sourceQuote && (
        <blockquote className="ait-quote">
          <p>{lesson.sourceQuote}</p>
          <footer>
            The answer{lesson.answeredBy ? ` ${lesson.answeredById === actor.userId ? "you" : firstName(lesson.answeredBy)} gave` : ""}
            {lesson.asker ? ` to ${lesson.asker}’s question` : ""}.{" "}
            {lesson.source && <Link href={`/admin/ai-team/inbox/${lesson.source.id}`}>See the question</Link>}
          </footer>
        </blockquote>
      )}

      {lesson.state === "proposed" && mayTrain ? (
        <>
          <h2 className="ait-h">Decide</h2>
          <p className="ait-sub">
            {byAi ? `${lesson.asker ?? "An AI employee"} wrote this wording from the answer above. ` : ""}Change it until it says what you mean. Nothing changes until you accept it.
          </p>
          {byAi && lesson.sourceHandedFigures && (
            <p className="ait-facts">
              The task this came from was given figures about the business. Once you accept it, everyone who can open Training can read this wording and the name of its saved test, so take any figure out of it first.
            </p>
          )}
          <LessonForm mode="accept" {...form} willSave={lesson.willSave} />
          <div className="ait-actions" style={{ marginTop: 20 }}>
            <ActionButton action={refuseLessonAction} fields={{ id: lesson.id }} busy="Saving…" className="pill pill-ghost">
              Refuse
            </ActionButton>
          </div>
        </>
      ) : (
        <>
          <h2 className="ait-h">{lesson.kind === "method" ? "The steps" : "Wording"}</h2>
          {byAi && lesson.currentVersion === 0 && !lesson.wordingWithheld ? <Said by={lesson.asker ?? "an AI employee"}>{lesson.body}</Said> : <p className="ait-detail ait-reads">{lesson.body}</p>}
          {lesson.state === "proposed" && <p className="ait-facts">Only the founder can accept or refuse this.</p>}
        </>
      )}

      {lesson.state === "in_force" && mayTrain && (
        <>
          <Fold summary="Change the wording" style={{ marginTop: 16 }}>
            <div style={{ padding: "4px 0 8px" }}>
              <LessonForm mode="reword" {...form} />
            </div>
          </Fold>
          <h2 className="ait-h">Retire</h2>
          <p className="ait-sub">AI employees stop reading it. Every wording is kept, and it can be restored.</p>
          {twoWays(retireLessonAction, "Retire", { id: lesson.id })}
        </>
      )}

      {lesson.state === "retired" && mayTrain && (
        <>
          <h2 className="ait-h">Restore</h2>
          <p className="ait-sub">Puts it back in force as it last read.</p>
          {twoWays(restoreLessonAction, "Restore", { id: lesson.id })}
        </>
      )}

      {(lesson.cases.length > 0 || lesson.willSave) && (
        <>
          <h2 className="ait-h">Saved test</h2>
          {lesson.cases.length > 0 ? (
            <SavedTests cases={lesson.cases} mayTrain={mayTrain} back={`${BASE}/${lesson.id}`} />
          ) : (
            <p className="ait-facts" style={{ marginTop: 0 }}>
              Accepting saves the task this came from as a test. Before a later change comes into use, that task can be done again, with nothing filed, to check the change did not undo this.
            </p>
          )}
        </>
      )}

      {lesson.versions.length > 0 && (
        <>
          <h2 className="ait-h">Every wording it has had</h2>
          <ul className="ait-list">
            {lesson.versions.map((v) => {
              const current = v.number === lesson.currentVersion;
              return (
                <li key={v.number}>
                  <strong>
                    Version {v.number}
                    {current && lesson.state === "in_force" ? ", in force" : ""}
                  </strong>
                  <small>
                    {firstName(v.author) ?? "Someone who has left"} · {dateTime(v.createdAt)} · {v.reason}
                  </small>
                  {!current && (
                    <Fold summary="Read this wording" style={{ marginTop: 8 }}>
                      <p className="ait-detail ait-reads" style={{ marginTop: 8 }}>
                        {v.title !== lesson.title ? `${v.title}\n\n` : ""}
                        {v.body}
                      </p>
                      {mayTrain && lesson.state !== "refused" && twoWays(restoreLessonAction, "Restore this wording", { id: lesson.id, number: String(v.number) })}
                    </Fold>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
