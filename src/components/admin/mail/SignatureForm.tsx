"use client";

import * as React from "react";
import { saveMailSignature, type MailActionState } from "@/app/actions/mail";
import type { Signature, SignatureKind } from "@/lib/mail/accounts";
import { brand } from "@/data/site";
import { CARD_LIMIT, signatureCard, tidyDetail } from "@/lib/mail/signature-card";
import { safeFragment } from "./editor-dom";
import { RichText, type RichTextHandle } from "./RichText";

const KINDS: { kind: SignatureKind; label: string }[] = [
  { kind: "card", label: "ThriveSphere signature" },
  { kind: "own", label: "Write my own" },
  { kind: "none", label: "No signature" },
];

/** The signature as it will arrive. Links in it are for show. */
function Preview({ html, label }: { html: string; label: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => box.current?.replaceChildren(safeFragment(html)), [html]);
  return <div ref={box} className="mail-signature-preview" role="group" aria-label={label} inert />;
}

export function SignatureForm({ mailbox, label, address, saved }: { mailbox: string; label: string; address: string; saved: Signature }) {
  const id = React.useId();
  const editor = React.useRef<RichTextHandle>(null);
  const [own, setOwn] = React.useState(saved.html);
  const [form, setForm] = React.useState(saved);
  const [changed, setChanged] = React.useState(false);
  const [state, setState] = React.useState<MailActionState>({ status: "idle", message: "" });
  const [pending, start] = React.useTransition();
  const save = () =>
    start(async () => {
      const r = await saveMailSignature({ ...form, mailbox, html: form.kind === "own" ? (editor.current?.html() ?? "") : "" });
      setState(r);
      if (r.status === "ok") setChanged(false);
    });
  const touched = () => {
    setChanged(true);
    setState({ status: "idle", message: "" });
  };
  const change = (next: Partial<Signature>) => {
    // Keep what they wrote, in case they come back to it.
    if (next.kind && form.kind === "own") setOwn(editor.current?.html() ?? "");
    setForm({ ...form, ...next });
    touched();
  };
  return (
    <div role="group" aria-labelledby={`${id}-title`}>
      <h3 className="adm-label" id={`${id}-title`}>
        {label}
      </h3>
      <div className="mail-signature-kinds" role="radiogroup" aria-label={`Kind of signature for ${label}`}>
        {KINDS.map((k) => (
          <label key={k.kind}>
            <input type="radio" name={`${id}-kind`} checked={form.kind === k.kind} onChange={() => change({ kind: k.kind })} />
            {k.label}
          </label>
        ))}
      </div>
      {form.kind === "card" && (
        <>
          <div className="mail-signature-fields">
            <div>
              <label className="adm-label" htmlFor={`${id}-name`}>
                Name
              </label>
              <input id={`${id}-name`} style={{ width: "100%" }} value={form.name} maxLength={CARD_LIMIT} autoComplete="name" placeholder="ThriveSphere Wellbeing" onChange={(e) => change({ name: e.target.value })} />
            </div>
            <div>
              <label className="adm-label" htmlFor={`${id}-position`}>
                Position
              </label>
              <input id={`${id}-position`} style={{ width: "100%" }} value={form.position} maxLength={CARD_LIMIT} autoComplete="organization-title" onChange={(e) => change({ position: e.target.value })} />
            </div>
            <div>
              <label className="adm-label" htmlFor={`${id}-phone`}>
                Phone number
              </label>
              <input id={`${id}-phone`} style={{ width: "100%" }} type="tel" value={form.phone} maxLength={30} autoComplete="tel" placeholder={brand.phone} aria-describedby={`${id}-phone-hint`} onChange={(e) => change({ phone: e.target.value })} />
              <p className="adm-hint" id={`${id}-phone-hint`}>
                Leave blank to use the business number.
              </p>
            </div>
          </div>
          <Preview label="How it will look" html={signatureCard({ name: tidyDetail(form.name), position: tidyDetail(form.position), phone: tidyDetail(form.phone) }, address)} />
        </>
      )}
      {form.kind === "own" && (
        <div className="mail-signature">
          <RichText ref={editor} initialHtml={own} label={`Signature for ${label}`} onChange={touched} />
        </div>
      )}
      <div className="mail-signature-foot">
        {form.kind === "none" ? (
          <span />
        ) : (
          <label>
            <input type="checkbox" checked={form.onReplies} onChange={(e) => change({ onReplies: e.target.checked })} />
            Add it to replies and forwards too
          </label>
        )}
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
