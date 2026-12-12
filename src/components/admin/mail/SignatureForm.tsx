"use client";

import * as React from "react";
import { saveMailSignature, type MailActionState } from "@/app/actions/mail";
import { RichText, type RichTextHandle } from "./RichText";

export function SignatureForm({ mailbox, label, html, onReplies }: { mailbox: string; label: string; html: string; onReplies: boolean }) {
  const editor = React.useRef<RichTextHandle>(null);
  const [replies, setReplies] = React.useState(onReplies);
  const [changed, setChanged] = React.useState(false);
  const [state, setState] = React.useState<MailActionState>({ status: "idle", message: "" });
  const [pending, start] = React.useTransition();
  const save = () =>
    start(async () => {
      const r = await saveMailSignature({ mailbox, html: editor.current?.html() ?? "", onReplies: replies });
      setState(r);
      if (r.status === "ok") setChanged(false);
    });
  const change = () => {
    setChanged(true);
    setState({ status: "idle", message: "" });
  };
  return (
    <div>
      <h3 className="adm-label">{label}</h3>
      <div className="mail-signature">
        <RichText ref={editor} initialHtml={html} label={`Signature for ${label}`} onChange={change} />
      </div>
      <div className="mail-signature-foot">
        <label>
          <input
            type="checkbox"
            checked={replies}
            onChange={(e) => {
              setReplies(e.target.checked);
              change();
            }}
          />
          Add it to replies and forwards too
        </label>
        <button type="button" className="mail-btn" data-kind="main" onClick={save} disabled={pending || !changed}>
          {pending ? "Saving…" : "Save signature"}
        </button>
      </div>
      {state.message && (
        <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "adm-error" : "adm-hint"}>
          {state.message}
        </p>
      )}
    </div>
  );
}
