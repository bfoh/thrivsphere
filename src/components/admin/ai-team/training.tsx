import * as React from "react";
import Link from "next/link";
import { bringUpToDateAction, setTestInUseAction } from "@/app/actions/ai-training";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { Badge, Notice } from "@/components/admin/ui";
import type { LessonRow, Standing } from "@/lib/ai-team/training/queries";
import { LESSON_BADGE, LESSON_STATE_BADGE, TEST_ORIGIN, checkWords, day, estimateWords, lessonOrigin, testFailureWords } from "@/lib/ai-team/words";

/** The parts the Training pages share. */

const BASE = "/admin/ai-team/training";
const Chevron = () => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.5 6l6 6-6 6" />
  </svg>
);

/** "the saved test" or "3 saved tests". */
export const testsWords = (cases: number) => (cases === 1 ? "the saved test" : `${cases} saved tests`);

/** Lessons, one tap target each: the title is the bold line, with what kind it is and where it came from. */
export function LessonRows({ rows, viewerId, showState = false }: { rows: LessonRow[]; viewerId: string; showState?: boolean }) {
  return (
    <ul className="ait-rows">
      {rows.map((l) => {
        const kind = LESSON_BADGE[l.kind] ?? { label: l.kind, tone: "neutral" as const };
        const state = LESSON_STATE_BADGE[l.state];
        return (
          <li key={l.id}>
            <Link className="ait-row" href={`${BASE}/${l.id}`}>
              <span>
                <span className="ait-row-meta">
                  <Badge tone={kind.tone}>{kind.label}</Badge>
                  {showState && state && <Badge tone={state.tone}>{state.label}</Badge>}
                  For {l.employee ?? "every AI employee"}
                </span>
                <span className="ait-row-ask">{l.title}</span>
                <span className="ait-row-due">{lessonOrigin(l, viewerId)}</span>
              </span>
              <Chevron />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Where one AI employee stands with Training, when there is something to say: its saved tests
 * are running, or it does not read everything in force yet. Bringing it up to date is offered
 * with its saved tests run first, which costs money, or without, which is recorded.
 */
export function StandingNotice({ s, mayTrain }: { s: Standing; mayTrain: boolean }) {
  if (s.running.length) {
    return (
      <Notice tone="info">
        <span>
          {s.name}’s saved {s.running.length === 1 ? "test is" : "tests are"} running against what changed. It comes into use when {s.running.length === 1 ? "it passes" : "they pass"}, and the inbox will say.{" "}
          <Link href={`/admin/ai-team/tasks/${s.running[0]}`}>See the test run</Link>
        </span>
      </Notice>
    );
  }
  if (!s.behind) return null;
  return (
    <div className="ait-behind">
      <p>
        <strong>{s.name} does not read the latest training yet.</strong>{" "}
        {s.failed ? "Its last change failed a saved test and is waiting for a decision in the inbox. " : ""}
        {s.added.length > 0 && `Bringing it up to date also gives it what every AI employee can do: ${s.added.map((a) => a.toLowerCase()).join(", ")}.`}
      </p>
      {mayTrain ? (
        <div className="ait-actions">
          {s.tests.cases > 0 ? (
            <>
              <ActionButton action={bringUpToDateAction} fields={{ id: s.id, then: "test" }} busy="Starting…">
                Run {testsWords(s.tests.cases)} first ({estimateWords(s.tests)})
              </ActionButton>
              <ActionButton action={bringUpToDateAction} fields={{ id: s.id, then: "skip" }} busy="Saving…" className="pill pill-ghost">
                Put into use without testing
              </ActionButton>
            </>
          ) : (
            <ActionButton action={bringUpToDateAction} fields={{ id: s.id, then: "skip" }} busy="Saving…">
              Bring {s.name} up to date
            </ActionButton>
          )}
        </div>
      ) : (
        <p className="ait-facts">Only the founder can bring it up to date.</p>
      )}
    </div>
  );
}

type Case = { id: string; title: string; checks: { kind: string; phrase?: string; cents?: number }[]; active: boolean; origin: string; lastRun: { outcome: string; detail: string | null; taskId: string | null; at: Date } | null };

/** Saved tests: what each checks, how its last run went, and whether it is still used. */
export function SavedTests({ cases, mayTrain, back }: { cases: Case[]; mayTrain: boolean; back: string }) {
  return (
    <ul className="ait-list">
      {cases.map((c) => (
        <li key={c.id}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
            <strong>{c.title}</strong>
            {!c.active && <Badge>Not used</Badge>}
            {c.lastRun?.outcome === "passed" && <Badge tone="ok">Passed</Badge>}
            {c.lastRun?.outcome === "failed" && <Badge tone="danger">Failed</Badge>}
            {c.lastRun?.outcome === "running" && <Badge tone="info">Running</Badge>}
          </div>
          <small>
            {TEST_ORIGIN[c.origin] ? `${TEST_ORIGIN[c.origin]}. ` : ""}The task is done again with nothing filed.{" "}
            {c.checks.length ? `It passes when: ${c.checks.map((check) => checkWords(check).replace(/^./, (ch) => ch.toLowerCase())).join("; ")}.` : "It passes when the run ends without failing."}
          </small>
          {c.lastRun && (
            <small>
              Last run on {day(c.lastRun.at)}
              {c.lastRun.outcome === "failed" && c.lastRun.detail ? `: ${testFailureWords(c.lastRun.detail)}` : ""}.{" "}
              {c.lastRun.taskId && <Link href={`/admin/ai-team/tasks/${c.lastRun.taskId}`}>See the run</Link>}
            </small>
          )}
          {mayTrain && (
            <div style={{ marginTop: 8 }}>
              <ActionButton action={setTestInUseAction} fields={{ id: c.id, active: c.active ? "0" : "1", back }} busy="Saving…" className="pill pill-ghost">
                {c.active ? "Stop using this test" : "Use this test again"}
              </ActionButton>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
