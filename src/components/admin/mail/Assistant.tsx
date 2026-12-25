"use client";

import * as React from "react";
import type { DraftedReply, InboxSummary, SummaryItem } from "@/lib/mail/assistant/types";
import { ASSISTANT } from "@/lib/mail/assistant/config";
import { shortDate } from "@/lib/mail/list-rules";
import type { MessageView } from "@/lib/mail/types";
import { Notice } from "../ui";
import { boxPath, mailApi, problemText } from "./api";
import { MailIcon } from "./MailIcon";

const GROUPS: { kind: SummaryItem["kind"]; title: string; note?: string }[] = [
  { kind: "yourself", title: "Please read these yourself", note: "These may be about someone who needs help. They are shown in their own words." },
  { kind: "reply", title: "Someone is waiting for an answer" },
  { kind: "information", title: "For your information" },
  { kind: "missed", title: "Not summarised" },
];

/** What is in the inbox. Every email it looked at is here, so nothing is hidden by a mistake. */
export function SummaryPane({ summary, at, busy, problem, now, onOpen, onAgain, onClose }: { summary: InboxSummary | null; at: Date | null; busy: boolean; problem: string; now: Date; onOpen: (item: SummaryItem) => void; onAgain: () => void; onClose: () => void }) {
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <article className="mail-reader" aria-labelledby="mail-summary-title" aria-busy={busy}>
      <div className="mail-reader-tools">
        <button type="button" className="mail-icon-btn" aria-label="Close the summary" title="Close the summary" onClick={onClose}>
          <MailIcon name="back" size={20} />
        </button>
        <span className="mail-tools-gap" />
        <button type="button" className="mail-btn" onClick={onAgain} disabled={busy}>
          {busy ? "Reading…" : "Read again"}
        </button>
      </div>
      <div className="mail-reader-scroll">
        <h1 id="mail-summary-title" ref={heading} tabIndex={-1} className="mail-subject">
          Your inbox in short
        </h1>
        <p className="mail-summary-note" role="status">
          {busy ? "Reading your newest emails. This can take a minute." : at ? `Read at ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. Written by an AI, which can miss things or get them wrong. Open an email to be sure.` : ""}
        </p>
        {(problem || summary?.problem) && !busy && <Notice tone="warn">{problem || summary?.problem}</Notice>}
        {summary && !summary.items.length && !busy && <p className="mail-summary-note">There is nothing in your inbox.</p>}
        {summary &&
          GROUPS.map(({ kind, title, note }) => {
            const items = summary.items.filter((i) => i.kind === kind);
            if (!items.length) return null;
            return (
              <section key={kind} className="mail-summary-group">
                <h2>
                  {title} <span>{items.length}</span>
                </h2>
                {note && <p className="mail-summary-note">{note}</p>}
                <ul>
                  {items.map((i) => (
                    <li key={i.threadId}>
                      <button type="button" className="mail-summary-item" onClick={() => onOpen(i)}>
                        <span className="mail-summary-head">
                          <strong>{i.from}</strong>
                          {i.unread && <em>Unread</em>}
                          <time dateTime={i.date ?? undefined}>{shortDate(i.date, now)}</time>
                        </span>
                        <span className="mail-summary-subject">
                          {i.subject || "(no subject)"}
                          {i.emails > 1 && `, ${i.emails} emails`}
                        </span>
                        {i.summary && <span>{i.summary}</span>}
                        {i.shortened && <small>This is a long email. Only the first part was read.</small>}
                      </button>
                      {i.text && <pre className="mail-plain mail-summary-whole">{i.text}</pre>}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        {summary?.more && !busy && <p className="mail-summary-note">This covers the newest 20 emails in your inbox. There are older ones in the list.</p>}
      </div>
    </article>
  );
}

/** The person says what they want to say; the draft opens in the ordinary editor. */
export function AskForReply({ box, message, folder, onDrafted }: { box: string; message: MessageView; folder: string; onDrafted: (drafted: DraftedReply) => void }) {
  const id = React.useId();
  const [words, setWords] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      const drafted = await mailApi<DraftedReply>(boxPath(box, "assistant/reply"), { method: "POST", body: { threadId: message.threadId, messageId: message.id, folder, instruction: words } });
      setWords("");
      onDrafted(drafted);
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mail-ask no-print" onSubmit={(e) => void ask(e)}>
      <label htmlFor={id}>Tell the assistant what to say</label>
      <textarea id={id} rows={2} value={words} minLength={2} maxLength={ASSISTANT.instruction} required placeholder="For example: Tuesday at 2pm is fine, and thank them for waiting" onChange={(e) => setWords(e.target.value)} />
      {problem && <Notice tone="warn">{problem}</Notice>}
      <div>
        <button type="submit" className="mail-btn" disabled={busy || words.trim().length < 2}>
          {busy ? "Writing…" : "Draft a reply"}
        </button>
        <small>It opens for you to read and change. Nothing is sent until you press Send.</small>
      </div>
    </form>
  );
}
