import * as React from "react";
import Link from "next/link";
import { Badge } from "@/components/admin/ui";
import { briefRows } from "@/lib/ai-team/brief";
import type { InboxRow } from "@/lib/ai-team/queries";
import { REQUEST_BADGE, agoWords, stepLine, weekday, type StepRow } from "@/lib/ai-team/words";

/** The parts the AI team's pages share. The markup follows the approved phone mock-up. */

const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
function Icon({ size = 18, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line}>
      {children}
    </svg>
  );
}
const Chevron = () => (
  <Icon>
    <path d="M9.5 6l6 6-6 6" />
  </Icon>
);
const STEP_ICONS = {
  ok: <path d="M5 12.5l4.5 4.5L19 7" />,
  refused: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4.5M12 15.8v.1" />
    </>
  ),
  none: <path d="M7 12h10" />,
};

/** Inbox rows: one tap target each. What is asked is the bold line; the deadline sits under it. */
export function InboxRows({ rows, now }: { rows: InboxRow[]; now: Date }) {
  return (
    <ul className="ait-rows">
      {rows.map((r) => {
        const badge = REQUEST_BADGE[r.kind] ?? { label: "Request", tone: "neutral" as const };
        const from = r.raisedBy === "system" ? "Raised by the system" : r.employee;
        const open = r.state === "open";
        return (
          <li key={r.id}>
            <Link className="ait-row" href={`/admin/ai-team/inbox/${r.id}`}>
              <span>
                <span className="ait-row-meta">
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  {from} · {agoWords(r.createdAt, now)}
                </span>
                <span className="ait-row-ask">{r.ask}</span>
                {r.taskTitle && <span className="ait-row-due">{r.taskTitle}</span>}
                {open && r.ifNoAnswer === "stop_task" && <span className="ait-row-due">Answer by {weekday(r.answerBy)}. If no answer, the task stops.</span>}
              </span>
              <Chevron />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Words an AI employee wrote: always in this box, always with this label, always plain text. */
export function Said({ by, children, note = false }: { by: string; children: string; note?: boolean }) {
  return (
    <div className="ait-said">
      <p className="ait-said-by">
        <Icon size={15}>
          <path d="M5 6.5h14v9.5h-8l-4 3v-3H5z" />
        </Icon>
        Written by {by}, an AI employee
      </p>
      <p className="ait-said-text" data-size={note ? "note" : undefined}>
        {children}
      </p>
    </div>
  );
}

/** What a task has done, one line per step, in words written by code from the log. */
export function Steps({ steps, tools, empty }: { steps: StepRow[]; tools: Record<string, { label: string; did?: string }>; empty: string }) {
  const lines = steps.flatMap((step) => stepLine(step, tools) ?? []);
  if (!lines.length) return <p style={{ margin: 0, fontSize: "var(--fs-base)", color: "var(--a-muted)" }}>{empty}</p>;
  return (
    <ul className="ait-steps">
      {lines.map((l, i) => (
        <li key={i} data-outcome={l.outcome === "ok" ? undefined : l.outcome}>
          <Icon>{STEP_ICONS[l.outcome]}</Icon>
          <span>{l.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Something folded shut that one tap opens. */
export function Fold({ summary, children, style }: { summary: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <details className="ait-fold" style={style}>
      <summary>
        {summary}
        <Icon>
          <path d="M6 9.5l6 6 6-6" />
        </Icon>
      </summary>
      {children}
    </details>
  );
}

/** What the AI employee was asked to do, folded shut. */
export function BriefFold({ brief, givenBy, style }: { brief: Record<string, unknown>; givenBy?: string; style?: React.CSSProperties }) {
  return (
    <Fold summary="What it was asked to do" style={style}>
      <dl>
        {briefRows(brief).map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.value}</dd>
          </div>
        ))}
        {givenBy && (
          <div>
            <dt>Given by</dt>
            <dd>{givenBy}</dd>
          </div>
        )}
      </dl>
    </Fold>
  );
}
