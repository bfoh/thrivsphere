"use client";

import * as React from "react";
import { initials, longDate, shortDate } from "@/lib/mail/list-rules";
import { formatPerson, type Person } from "@/lib/mail/recipients";
import type { FolderView, MailAction, MailKind, MessageView, ThreadView } from "@/lib/mail/types";
import { Notice } from "../ui";
import type { DraftedReply } from "@/lib/mail/assistant/types";
import { AskForReply } from "./Assistant";
import { attachmentPath, boxPath, mailApi, problemText } from "./api";
import { EmailFrame } from "./EmailFrame";
import { MailIcon, type MailIconName } from "./MailIcon";
import { MoveMenu } from "./MailList";

const names = (list: Person[]) => list.map((p) => p.name || p.address).join(", ");

export function ReaderSkeleton() {
  return (
    <div className="mail-skeleton mail-skeleton-reader" role="status" aria-label="Opening email">
      <i style={{ width: "60%", height: 22 }} />
      <i style={{ width: "35%" }} />
      <i style={{ width: "90%" }} />
      <i style={{ width: "84%" }} />
      <i style={{ width: "70%" }} />
    </div>
  );
}

export function MailReader({
  box,
  shared,
  thread,
  openId,
  subject,
  folder,
  folders,
  starred,
  now,
  onBack,
  onAction,
  onCompose,
  assistant,
  onThread,
  onMessage,
}: {
  box: string;
  shared: boolean;
  thread: ThreadView;
  openId: string;
  subject: string;
  folder: string | null;
  folders: FolderView[] | undefined;
  starred: boolean;
  now: Date;
  onBack: () => void;
  onAction: (action: MailAction, folder?: string) => void;
  onCompose: (kind: Exclude<MailKind, "new">, message: MessageView, drafted?: DraftedReply) => void;
  assistant: boolean;
  onThread: (thread: ThreadView) => void;
  onMessage: (text: string, tone?: "danger") => void;
}) {
  const last = thread.messages[thread.messages.length - 1];
  const [busy, setBusy] = React.useState(false);
  const heading = React.useRef<HTMLHeadingElement>(null);
  // On a phone the list has gone; move the reader of the screen here too.
  React.useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const claim = async (claimed: boolean) => {
    setBusy(true);
    try {
      const { handling } = await mailApi<{ handling: ThreadView["handling"] }>(boxPath(box, `threads/${encodeURIComponent(last.threadId)}`), { method: "POST", body: { claimed } });
      onThread({ ...thread, handling });
    } catch (err) {
      onMessage(problemText(err), "danger");
    } finally {
      setBusy(false);
    }
  };
  const tool = (icon: MailIconName, label: string, act: () => void, filled = false) => (
    <button type="button" className="mail-icon-btn" aria-label={label} aria-pressed={filled || undefined} title={label} onClick={act}>
      <MailIcon name={icon} size={18} filled={filled} />
    </button>
  );
  const h = thread.handling;

  return (
    <article className="mail-reader" aria-labelledby="mail-subject">
      <div className="mail-reader-tools no-print">
        <button type="button" className="mail-icon-btn mail-back" aria-label="Back to the list" onClick={onBack}>
          <MailIcon name="back" size={20} />
        </button>
        {folder !== "ARCHIVED" && folder !== "SENT" && tool("archive", "Archive", () => onAction("archive"))}
        {folder === "TRASH" ? tool("archive", "Move back to the inbox", () => onAction("inbox")) : tool("trash", "Move to Trash", () => onAction("trash"))}
        {tool("unread", "Mark as unread", () => onAction("unread"))}
        {tool("star", starred ? "Remove star" : "Star", () => onAction(starred ? "unstar" : "star"), starred)}
        <MoveMenu folder={folder} folders={folders} onAction={onAction} />
        <span className="mail-tools-gap" />
        {tool("print", "Print", () => window.print())}
      </div>

      <div className="mail-reader-scroll">
        <h1 id="mail-subject" ref={heading} tabIndex={-1} className="mail-subject">
          {subject || "(no subject)"}
        </h1>

        {shared && h && (
          <div className="mail-handling no-print">
            <span className="mail-avatar" aria-hidden="true">
              {h.claimedBy ? initials(h.claimedBy) : "–"}
            </span>
            <span>
              <strong>{h.claimedBy ? (h.claimedByMe ? "You're handling this" : `${h.claimedBy} is handling this`) : "Nobody is handling this yet"}</strong>
              {h.events.length > 0 && (
                <details>
                  <summary>History</summary>
                  <ul>
                    {h.events.map((e, i) => (
                      <li key={i}>
                        {e.who} {e.action}, {shortDate(e.at, now)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </span>
            <button type="button" className="mail-btn" disabled={busy} onClick={() => void claim(!h.claimedByMe)}>
              {h.claimedByMe ? "Let it go" : h.claimedBy ? "Take over" : "I'll handle it"}
            </button>
          </div>
        )}

        {thread.messages.map((m) => (
          <Message key={m.id} box={box} message={m} last={m.id === last.id} startOpen={m.id === last.id || m.id === openId || m.unread} now={now} onCompose={onCompose} />
        ))}

        <div className="mail-answer no-print">
          <button type="button" className="mail-btn" data-kind="main" onClick={() => onCompose("reply", last)}>
            <MailIcon name="reply" size={16} /> Reply
          </button>
          <button type="button" className="mail-btn" onClick={() => onCompose("reply_all", last)}>
            <MailIcon name="replyAll" size={16} /> Reply all
          </button>
          <button type="button" className="mail-btn" onClick={() => onCompose("forward", last)}>
            <MailIcon name="forward" size={16} /> Forward
          </button>
        </div>
        {assistant && <AskForReply box={box} message={last} folder={folder ?? last.folder} onDrafted={(drafted) => onCompose("reply", last, drafted)} />}
      </div>
    </article>
  );
}

function Message({ box, message, last, startOpen, now, onCompose }: { box: string; message: MessageView; last: boolean; startOpen: boolean; now: Date; onCompose: (kind: Exclude<MailKind, "new">, m: MessageView) => void }) {
  const [open, setOpen] = React.useState(startOpen);
  const [whole, setWhole] = React.useState<MessageView | null>(null);
  const [problem, setProblem] = React.useState("");
  const [details, setDetails] = React.useState(false);
  const [plain, setPlain] = React.useState(false);
  const [remote, setRemote] = React.useState(false);
  const [inline, setInline] = React.useState<Record<string, string> | null>(null);
  const m = whole ?? message;
  const name = m.from?.name || m.from?.address || "Unknown sender";

  // Long conversations arrive with their oldest messages left out until opened.
  const wanted = open && m.partial;
  React.useEffect(() => {
    if (!wanted) return;
    let here = true;
    mailApi<{ message: MessageView }>(boxPath(box, `messages/${encodeURIComponent(message.id)}`)).then(
      (r) => here && setWhole(r.message),
      (err) => here && setProblem(problemText(err))
    );
    return () => {
      here = false;
    };
  }, [wanted, box, message.id]);

  const ids = m.inlineImages.map((i) => i.attachmentId).join(",");
  const places = React.useRef(m.inlineImages);
  React.useEffect(() => {
    places.current = m.inlineImages;
  });
  React.useEffect(() => {
    if (!open || !ids) return;
    let here = true;
    mailApi<{ images: Record<string, string> }>(boxPath(box, `messages/${encodeURIComponent(message.id)}/inline?ids=${encodeURIComponent(ids)}`)).then(
      (r) => here && setInline(Object.fromEntries(places.current.flatMap((p) => (r.images[p.attachmentId] ? [[p.cid, r.images[p.attachmentId]]] : [])))),
      () => {}
    );
    return () => {
      here = false;
    };
  }, [open, ids, box, message.id]);

  const line = (label: string, list: Person[]) =>
    list.length > 0 && (
      <div>
        <dt>{label}</dt>
        <dd>{list.map(formatPerson).join(", ")}</dd>
      </div>
    );

  return (
    <section className="mail-message" data-open={open} aria-label={`From ${name}, ${longDate(m.date)}`}>
      <div className="mail-message-head">
        <span className="mail-avatar" aria-hidden="true">
          {initials(name)}
        </span>
        <div className="mail-message-who">
          <button type="button" className="mail-message-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <strong>{name}</strong>
            {m.from?.name && <span className="mail-message-address">{m.from.address}</span>}
          </button>
          {open ? (
            <button type="button" className="mail-message-to" aria-expanded={details} onClick={() => setDetails(!details)}>
              to {names([...m.to, ...m.cc]) || "undisclosed recipients"} <MailIcon name="down" size={12} />
            </button>
          ) : (
            <span className="mail-message-preview">{m.preview}</span>
          )}
        </div>
        <time dateTime={m.date ?? undefined} title={longDate(m.date)}>
          {open ? longDate(m.date) : shortDate(m.date, now)}
        </time>
      </div>

      {open && (
        <div className="mail-message-body">
          {details && (
            <dl className="mail-details">
              {line("From", m.from ? [m.from] : [])}
              {line("Reply to", m.replyTo.filter((p) => p.address !== m.from?.address))}
              {line("To", m.to)}
              {line("Cc", m.cc)}
              {line("Bcc", m.bcc)}
              <div>
                <dt>Date</dt>
                <dd>{longDate(m.date)}</dd>
              </div>
            </dl>
          )}
          {m.warning && <Notice tone="warn">{m.warning}</Notice>}
          {m.remoteImages > 0 && !remote && !plain && (
            <div className="mail-images no-print">
              <MailIcon name="image" size={16} />
              <span>Pictures from the web are hidden, because they can tell the sender you&rsquo;ve opened this.</span>
              <button type="button" className="mail-text-btn" onClick={() => setRemote(true)}>
                Show pictures
              </button>
            </div>
          )}
          {m.partial ? (
            problem ? (
              <Notice tone="danger">{problem}</Notice>
            ) : (
              <ReaderSkeleton />
            )
          ) : plain || (m.warning && !m.document.includes("<body><") && m.text) ? (
            <pre className="mail-plain">{m.text || "This email has no plain text."}</pre>
          ) : (
            <EmailFrame html={m.document} title={`Email from ${name}`} showRemote={remote} inline={inline} />
          )}

          {m.attachments.length > 0 && (
            <ul className="mail-files mail-files-received" aria-label="Attachments">
              {m.attachments.map((a) => (
                <li key={a.id} data-risky={a.risky}>
                  <MailIcon name="clip" size={15} />
                  <span className="mail-file-name">
                    {a.filename}
                    {a.risky && <small>This kind of file can harm your computer. Only open it if you were expecting it.</small>}
                  </span>
                  {a.preview && (
                    <a href={attachmentPath(box, m.id, a, true)} target="_blank" rel="noopener noreferrer" className="mail-text-btn">
                      View<span className="visually-hidden"> {a.filename}</span>
                    </a>
                  )}
                  <a href={attachmentPath(box, m.id, a, false)} download={a.filename} className="mail-icon-btn" aria-label={`Download ${a.filename}`} title="Download">
                    <MailIcon name="download" size={16} />
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className="mail-message-foot no-print">
            {!last && (
              <>
                <button type="button" className="mail-text-btn" onClick={() => onCompose("reply", m)}>
                  Reply
                </button>
                <button type="button" className="mail-text-btn" onClick={() => onCompose("reply_all", m)}>
                  Reply all
                </button>
                <button type="button" className="mail-text-btn" onClick={() => onCompose("forward", m)}>
                  Forward
                </button>
              </>
            )}
            <button type="button" className="mail-text-btn" aria-pressed={plain} onClick={() => setPlain(!plain)}>
              {plain ? "Show formatting" : "Plain text"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
