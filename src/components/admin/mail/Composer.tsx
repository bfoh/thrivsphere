"use client";

import * as React from "react";
import { NavIcon } from "../NavIcon";
import { checkUpload, formatBytes } from "@/lib/mail/files";
import { MAX_RECIPIENTS, parseRecipients } from "@/lib/mail/recipients";
import type { MailKind, UploadView } from "@/lib/mail/types";
import { boxPath, mailApi, problemText, removeUpload, uploadFile } from "./api";
import { ConfirmDialog } from "./ConfirmDialog";
import { isBlank, safeFragment } from "./editor-dom";
import { MailIcon } from "./MailIcon";
import { PeopleInput, type People } from "./PeopleInput";
import { RichText, type RichTextHandle } from "./RichText";

/** An email being written. Several can be open at once, each in its own window. */
export type Compose = {
  /** Made once; also what stops the same email going out twice. */
  id: string;
  box: string;
  kind: MailKind;
  sourceMessageId: string | null;
  includeOriginal: boolean;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  html: string;
  uploads: UploadView[];
  draftId: string | null;
  notice: string | null;
  /** Files still being fetched from the original email. */
  copyFrom: string | null;
  /** Drafts already have theirs in the text. */
  addSignature: boolean;
};

export type Identity = { key: string; address: string; name: string; signature: string; signatureOnReplies: boolean };

type Attached = { key: string; filename: string; bytes: number; progress: number | null; id: string | null; abort?: AbortController };

const QUIET_MS = 6_000;
/** Saving to Lark uses up the month's requests, so changes are gathered up. */
const BETWEEN_MS = 40_000;
const TITLES: Record<MailKind, string> = { new: "New email", reply: "Reply", reply_all: "Reply to all", forward: "Forward" };

export function Composer({
  compose,
  identities,
  people,
  minimised,
  onMinimise,
  onClose,
  onSent,
  onDraftChanged,
  onMessage,
}: {
  compose: Compose;
  identities: Identity[];
  people: People;
  minimised: boolean;
  onMinimise: (minimised: boolean) => void;
  onClose: () => void;
  onSent: (box: string, compose: Compose, alreadySent: boolean) => void;
  onDraftChanged: (box: string, draftId: string | null) => void;
  onMessage: (text: string, tone?: "danger") => void;
}) {
  const ids = React.useId();
  const editor = React.useRef<RichTextHandle>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [box, setBox] = React.useState(compose.box);
  const [to, setTo] = React.useState(compose.to);
  const [cc, setCc] = React.useState(compose.cc);
  const [bcc, setBcc] = React.useState(compose.bcc);
  const [subject, setSubject] = React.useState(compose.subject);
  const [includeOriginal, setIncludeOriginal] = React.useState(compose.includeOriginal);
  const [showCc, setShowCc] = React.useState(!!compose.cc);
  const [showBcc, setShowBcc] = React.useState(!!compose.bcc);
  const [files, setFiles] = React.useState<Attached[]>(() => compose.uploads.map((u) => ({ key: u.id, id: u.id, filename: u.filename, bytes: u.bytes, progress: null })));
  const [copying, setCopying] = React.useState(!!compose.copyFrom);
  const [expanded, setExpanded] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const [saved, setSaved] = React.useState<"" | "saving" | "saved" | "failed">(compose.draftId ? "saved" : "");
  const [asking, setAsking] = React.useState<"discard" | "subject" | null>(null);
  const [edits, setEdits] = React.useState(0);

  const draftId = React.useRef(compose.draftId);
  const work = React.useRef<Promise<unknown>>(Promise.resolve());
  const savedEdits = React.useRef(0);
  const lastSave = React.useRef(0);
  const done = React.useRef(false);
  const identity = identities.find((i) => i.key === box) ?? identities[0];
  const locked = compose.kind !== "new" || compose.draftId !== null;
  const touched = () => setEdits((n) => n + 1);
  const uploading = files.some((f) => f.progress !== null);

  const content = () => ({
    kind: compose.kind,
    sourceMessageId: compose.sourceMessageId,
    includeOriginal,
    to,
    cc,
    bcc,
    subject,
    html: editor.current?.html() ?? "",
    uploads: files.flatMap((f) => (f.id ? [f.id] : [])),
    draftId: draftId.current,
  });

  const empty = () => {
    const el = editor.current?.element();
    if (to.trim() || cc.trim() || bcc.trim() || files.length > 0) return false;
    if (subject.trim() && compose.kind === "new") return false;
    const copy = el?.cloneNode(true) as HTMLElement | undefined;
    copy?.querySelector("[data-signature]")?.remove();
    return !copy || isBlank(copy);
  };

  /** One save at a time, each with the newest words. */
  const save = (): Promise<boolean> => {
    const mine = edits;
    const run = async () => {
      if (done.current || savedEdits.current >= mine || empty()) return true;
      setSaved("saving");
      lastSave.current = Date.now();
      try {
        const r = await mailApi<{ draftId: string }>(boxPath(box, "drafts"), { method: "POST", body: content() });
        const created = draftId.current !== r.draftId;
        draftId.current = r.draftId;
        savedEdits.current = mine;
        setSaved("saved");
        if (created) onDraftChanged(box, r.draftId);
        return true;
      } catch {
        setSaved("failed");
        return false;
      }
    };
    const next = work.current.then(run, run);
    work.current = next;
    return next;
  };
  const latestSave = React.useRef(save);
  React.useEffect(() => {
    latestSave.current = save;
  });

  React.useEffect(() => {
    if (edits === 0 || sending || uploading || copying) return;
    const wait = Math.max(QUIET_MS, lastSave.current + BETWEEN_MS - Date.now());
    const timer = window.setTimeout(() => void latestSave.current(), wait);
    return () => window.clearTimeout(timer);
  }, [edits, sending, uploading, copying]);

  React.useEffect(() => {
    if (edits === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!done.current && savedEdits.current < edits) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edits]);

  // Going to another page of the back office closes the window without asking,
  // so whatever is unsaved is saved on the way out.
  const leave = React.useRef(() => {});
  React.useEffect(() => {
    leave.current = () => {
      if (done.current || sending || savedEdits.current >= edits || empty()) return;
      const body = content();
      work.current = work.current.then(() => mailApi(boxPath(box, "drafts"), { method: "POST", body: { ...body, draftId: draftId.current } })).catch(() => {});
    };
  });
  React.useLayoutEffect(() => () => leave.current(), []);

  // A forwarded email brings its files with it.
  const copyFrom = React.useRef(compose.copyFrom);
  React.useEffect(() => {
    const from = copyFrom.current;
    if (!from) return;
    copyFrom.current = null;
    mailApi<{ uploads: UploadView[]; skipped: string[] }>(boxPath(compose.box, `messages/${encodeURIComponent(from)}/copy`), { method: "POST" })
      .then((r) => {
        setFiles((list) => [...list, ...r.uploads.map((u) => ({ key: u.id, id: u.id, filename: u.filename, bytes: u.bytes, progress: null }))]);
        if (r.skipped.length > 0) setProblem(`These files couldn't be brought across: ${r.skipped.join(", ")}.`);
      })
      .catch((err) => setProblem(`The original's files couldn't be brought across. ${problemText(err)}`))
      .finally(() => setCopying(false));
  }, [compose.box]);

  const attach = (chosen: File[]) => {
    let bytes = files.reduce((n, f) => n + f.bytes, 0);
    let count = files.length;
    const problems: string[] = [];
    for (const file of chosen) {
      const bad = checkUpload(file, { bytes, count });
      if (bad) {
        problems.push(bad);
        continue;
      }
      bytes += file.size;
      count++;
      const key = crypto.randomUUID();
      const abort = new AbortController();
      setFiles((list) => [...list, { key, id: null, filename: file.name, bytes: file.size, progress: 0, abort }]);
      uploadFile(file, (progress) => setFiles((list) => list.map((f) => (f.key === key ? { ...f, progress } : f))), abort.signal)
        .then((u) => {
          setFiles((list) => list.map((f) => (f.key === key ? { ...f, id: u.id, filename: u.filename, progress: null } : f)));
          touched();
        })
        .catch((err) => {
          if (abort.signal.aborted) return;
          setFiles((list) => list.filter((f) => f.key !== key));
          setProblem(`"${file.name}" wasn't attached. ${problemText(err)}`);
        });
    }
    setProblem(problems[0] ?? "");
  };
  const detach = (f: Attached) => {
    f.abort?.abort();
    setFiles((list) => list.filter((x) => x.key !== f.key));
    if (f.id) void removeUpload(f.id);
    touched();
  };

  const changeFrom = (key: string) => {
    const next = identities.find((i) => i.key === key);
    if (!next) return;
    // A draft belongs to one mailbox. It moves by being made again in the other.
    const old = { box, id: draftId.current };
    work.current = work.current.then(async () => {
      const id = draftId.current ?? old.id;
      draftId.current = null;
      if (id) await mailApi(boxPath(old.box, `drafts/${encodeURIComponent(id)}`), { method: "DELETE" }).catch(() => {});
    });
    const holder = editor.current?.element()?.querySelector<HTMLElement>("[data-signature]");
    if (holder) holder.replaceChildren(safeFragment(next.signature));
    else if (next.signature) {
      const made = document.createElement("div");
      made.dataset.signature = "";
      made.appendChild(safeFragment(next.signature));
      editor.current?.element()?.append(document.createElement("br"), made);
    }
    setBox(key);
    touched();
  };

  const check = (): string | null => {
    const all = [to, cc, bcc].map(parseRecipients);
    const bad = all.flatMap((r) => r.invalid)[0];
    if (bad) return `"${bad}" isn't an email address. Check it and try again.`;
    const n = all.reduce((sum, r) => sum + r.people.length, 0);
    if (n === 0) return "Add at least one person to send to.";
    if (n > MAX_RECIPIENTS) return `An email can go to up to ${MAX_RECIPIENTS} people.`;
    if (uploading || copying) return "Wait for the attachments to finish uploading.";
    return null;
  };

  const send = async (anyway = false) => {
    if (sending) return;
    const bad = check();
    setProblem(bad ?? "");
    if (bad) return;
    if (!subject.trim() && !anyway) {
      setAsking("subject");
      return;
    }
    setAsking(null);
    setSending(true);
    // Let a save that has started finish, so it can't bring the draft back afterwards.
    await work.current.catch(() => {});
    try {
      const r = await mailApi<{ alreadySent: boolean }>(boxPath(box, "send"), { method: "POST", body: { ...content(), sendId: compose.id } });
      done.current = true;
      onSent(box, compose, r.alreadySent);
    } catch (err) {
      setProblem(problemText(err));
      setSending(false);
    }
  };

  const close = async () => {
    if (sending) return;
    if (uploading || copying) {
      setProblem("Wait for the attachments to finish uploading, or remove them.");
      return;
    }
    if (empty() && !draftId.current) {
      done.current = true;
      onClose();
      return;
    }
    const changed = savedEdits.current < edits;
    if (await save()) {
      done.current = true;
      if (changed) {
        onMessage("Saved in Drafts.");
        onDraftChanged(box, draftId.current);
      }
      onClose();
    } else setProblem("This couldn't be saved to Drafts. Try again, or copy your text before closing.");
  };

  const discard = async () => {
    done.current = true;
    setAsking(null);
    files.forEach((f) => {
      f.abort?.abort();
      if (f.id) void removeUpload(f.id);
    });
    const target = box;
    onClose();
    await work.current.catch(() => {});
    if (!draftId.current) return;
    try {
      await mailApi(boxPath(target, `drafts/${encodeURIComponent(draftId.current)}`), { method: "DELETE" });
      onDraftChanged(target, null);
      onMessage("Draft discarded.");
    } catch (err) {
      onMessage(`The draft is still in Lark. ${problemText(err)}`, "danger");
    }
  };

  const title = subject.trim() || TITLES[compose.kind];
  const signature = compose.addSignature && (compose.kind === "new" || identity.signatureOnReplies) ? identity.signature : "";
  const field = (name: "To" | "Cc" | "Bcc", value: string, set: (v: string) => void) => {
    const { invalid } = parseRecipients(value);
    return (
      <div className="mail-field">
        <label htmlFor={`${ids}-${name}`}>{name}</label>
        <PeopleInput
          several
          people={people}
          others={[to, cc, bcc]}
          id={`${ids}-${name}`}
          type="text"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          disabled={sending}
          aria-invalid={problem !== "" && invalid.length > 0}
          autoFocus={name === "To" && !value && compose.kind !== "reply" && compose.kind !== "reply_all"}
          onChange={(v) => {
            set(v);
            setProblem("");
            touched();
          }}
        />
      </div>
    );
  };

  return (
    <section
      className="mail-composer"
      data-minimised={minimised}
      data-expanded={expanded}
      aria-label={title}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files") || sending) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (e.dataTransfer.files.length === 0 || sending) return;
        e.preventDefault();
        attach(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="mail-composer-head">
        <button type="button" className="mail-composer-title" onClick={() => onMinimise(!minimised)} aria-expanded={!minimised}>
          {title}
        </button>
        <button type="button" className="mail-icon-btn" aria-label={minimised ? "Open" : "Minimise"} title={minimised ? "Open" : "Minimise"} onClick={() => onMinimise(!minimised)}>
          <MailIcon name={minimised ? "down" : "minimise"} size={16} />
        </button>
        <button type="button" className="mail-icon-btn mail-composer-expand" aria-label={expanded ? "Smaller window" : "Larger window"} title={expanded ? "Smaller window" : "Larger window"} onClick={() => { setExpanded(!expanded); onMinimise(false); }}>
          <MailIcon name={expanded ? "shrink" : "expand"} size={16} />
        </button>
        <button type="button" className="mail-icon-btn" aria-label="Save and close" title="Save and close" onClick={close} disabled={sending}>
          <NavIcon name="close" size={16} />
        </button>
      </header>

      <div className="mail-composer-body" hidden={minimised}>
        {compose.notice && <p className="mail-composer-note">{compose.notice}</p>}
        <div className="mail-field">
          <label htmlFor={`${ids}-from`}>From</label>
          {identities.length > 1 && !locked ? (
            <select id={`${ids}-from`} value={box} onChange={(e) => changeFrom(e.target.value)} disabled={sending}>
              {identities.map((i) => (
                <option key={i.key} value={i.key}>
                  {i.name === i.address ? i.address : `${i.name} <${i.address}>`}
                </option>
              ))}
            </select>
          ) : (
            <span className="mail-field-fixed">{identity.name === identity.address ? identity.address : `${identity.name} <${identity.address}>`}</span>
          )}
        </div>
        <div className="mail-field-row">
          {field("To", to, setTo)}
          {!showCc && (
            <button type="button" className="mail-text-btn" onClick={() => setShowCc(true)}>
              Cc
            </button>
          )}
          {!showBcc && (
            <button type="button" className="mail-text-btn" onClick={() => setShowBcc(true)}>
              Bcc
            </button>
          )}
        </div>
        {showCc && field("Cc", cc, setCc)}
        {showBcc && field("Bcc", bcc, setBcc)}
        <div className="mail-field">
          <label htmlFor={`${ids}-subject`}>Subject</label>
          <input id={`${ids}-subject`} type="text" value={subject} maxLength={500} disabled={sending} onChange={(e) => { setSubject(e.target.value); touched(); }} />
        </div>

        <RichText ref={editor} initialHtml={compose.html} signature={signature} label="Message" autoFocus={compose.kind === "reply" || compose.kind === "reply_all"} disabled={sending} onChange={touched} onFiles={attach}>
          <span className="mail-tools-gap" />
          <button type="button" className="mail-icon-btn" aria-label="Attach files" title="Attach files" disabled={sending} onClick={() => fileInput.current?.click()}>
            <MailIcon name="clip" size={16} />
          </button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { attach(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        </RichText>

        {compose.sourceMessageId && compose.kind !== "new" && (
          <label className="mail-include">
            <input type="checkbox" checked={includeOriginal} disabled={sending} onChange={(e) => { setIncludeOriginal(e.target.checked); touched(); }} />
            Include the original email underneath
          </label>
        )}

        {(files.length > 0 || copying) && (
          <ul className="mail-files" aria-label="Attachments">
            {files.map((f) => (
              <li key={f.key}>
                <MailIcon name="clip" size={14} />
                <span className="mail-file-name">{f.filename}</span>
                <span className="mail-file-size">{f.progress === null ? formatBytes(f.bytes) : `${Math.round(f.progress * 100)}%`}</span>
                <button type="button" className="mail-icon-btn" aria-label={`Remove ${f.filename}`} onClick={() => detach(f)} disabled={sending}>
                  <NavIcon name="close" size={14} />
                </button>
                {f.progress !== null && <progress value={f.progress} aria-label={`Uploading ${f.filename}`} />}
              </li>
            ))}
            {copying && <li className="mail-file-wait">Bringing the original&rsquo;s files across…</li>}
          </ul>
        )}

        {problem && (
          <p className="mail-composer-problem" role="alert">
            {problem}
          </p>
        )}
        <footer className="mail-composer-foot">
          <button type="button" className="mail-btn" data-kind="main" onClick={() => void send()} disabled={sending}>
            <MailIcon name="send" size={16} />
            {sending ? "Sending…" : "Send"}
          </button>
          <span className="mail-saved" role="status">
            {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved in Drafts" : saved === "failed" ? "Not saved yet" : ""}
          </span>
          <button type="button" className="mail-icon-btn" aria-label="Discard" title="Discard" onClick={() => (empty() && !draftId.current ? void discard() : setAsking("discard"))} disabled={sending}>
            <MailIcon name="trash" size={17} />
          </button>
        </footer>
      </div>
      {dragging && <div className="mail-drop">Drop files to attach them</div>}
      {asking === "discard" && (
        <ConfirmDialog title="Discard this email?" confirm="Discard" danger onConfirm={() => void discard()} onClose={() => setAsking(null)}>
          What you&rsquo;ve written will be deleted from Drafts as well.
        </ConfirmDialog>
      )}
      {asking === "subject" && (
        <ConfirmDialog title="Send without a subject?" confirm="Send anyway" onConfirm={() => void send(true)} onClose={() => setAsking(null)}>
          This email has no subject line.
        </ConfirmDialog>
      )}
    </section>
  );
}
