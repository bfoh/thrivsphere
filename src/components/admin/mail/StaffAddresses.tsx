"use client";

import * as React from "react";
import { addStaff, findStaffAddresses, giveStaff, type MailActionState } from "@/app/actions/mail";
import type { StaffAddress } from "@/lib/mail/staff-addresses";
import { ConfirmDialog } from "./ConfirmDialog";
import { Result } from "./SharedMailboxes";

/** The founder's controls for staff addresses. Every action is checked again on the server. */

const idle: MailActionState = { status: "idle", message: "" };

/** Someone new, or `person`, who is in Lark without an address. */
function AddressForm({ person, domain, onDone, onCancel }: { person?: StaffAddress; domain: string; onDone: (r: MailActionState) => void; onCancel: () => void }) {
  const id = React.useId();
  const [name, setName] = React.useState(person?.name ?? "");
  const [email, setEmail] = React.useState("");
  const [local, setLocal] = React.useState("");
  const [asking, setAsking] = React.useState(false);
  const [state, setState] = React.useState(idle);
  const [pending, start] = React.useTransition();
  const address = `${local.trim().toLowerCase()}@${domain}`;
  const save = () =>
    start(async () => {
      const r = await (person ? giveStaff({ personId: person.id, localPart: local }) : addStaff({ name, email, localPart: local }));
      setAsking(false);
      if (r.status === "ok") onDone(r);
      else setState(r);
    });
  return (
    <form
      className="mail-shared"
      aria-label={person ? `Address for ${person.name}` : "New member of staff"}
      onSubmit={(e) => {
        e.preventDefault();
        setState(idle);
        setAsking(true);
      }}
    >
      <div className="mail-signature-fields">
        {!person && (
          <>
            <div>
              <label className="adm-label" htmlFor={`${id}-name`}>
                Their name
              </label>
              <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={64} autoComplete="off" style={{ width: "100%" }} />
            </div>
            <div>
              <label className="adm-label" htmlFor={`${id}-email`}>
                Their own email, for the invitation
              </label>
              <input id={`${id}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="off" style={{ width: "100%" }} />
            </div>
          </>
        )}
        <div>
          <label className="adm-label" htmlFor={`${id}-address`}>
            {person ? `New address for ${person.name}` : "New address"}
          </label>
          <div className="mail-address">
            <input id={`${id}-address`} value={local} onChange={(e) => setLocal(e.target.value)} required maxLength={63} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-domain`} />
            <span id={`${id}-domain`}>@{domain}</span>
          </div>
        </div>
      </div>
      <div className="mail-shared-actions" style={{ marginTop: 14 }}>
        <button type="button" className="mail-btn" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <button className="mail-btn" data-kind="main" disabled={pending}>
          Create address
        </button>
      </div>
      <Result state={state} />
      {asking && (
        <ConfirmDialog title={`Create ${address}?`} confirm={pending ? "Creating…" : "Create"} busy={pending} onConfirm={save} onClose={() => setAsking(false)}>
          {person ? `This gives ${person.name} a real email address in Lark.` : `This adds ${name.trim()} to the business in Lark, and Lark sends an invitation to ${email.trim()}.`} It can only be changed or removed in the Lark Admin Console.
        </ConfirmDialog>
      )}
    </form>
  );
}

export function StaffAddresses({ domain }: { domain: string }) {
  const [people, setPeople] = React.useState<StaffAddress[] | null>(null);
  const [form, setForm] = React.useState<{ person?: StaffAddress } | null>(null);
  const [state, setState] = React.useState(idle);
  const [pending, start] = React.useTransition();
  // Asked for, not loaded with the page, because Lark counts every request.
  const show = (after?: MailActionState) =>
    start(async () => {
      const r = await findStaffAddresses();
      if (r.status === "ok") setPeople(r.people);
      setState(after ?? r);
    });
  const open = (person?: StaffAddress) => {
    setState(idle);
    setForm({ person });
  };
  const close = () => setForm(null);
  const done = (r: MailActionState) => {
    close();
    setState(r);
    show(r);
  };
  return (
    <div style={{ display: "grid", gap: 16 }}>
      {people && people.length > 0 && (
        <ul className="mail-staff" aria-label="Everyone in Lark">
          {people.map((p) => (
            <li key={p.id}>
              <div>
                <strong>{p.name}</strong>
                <span>
                  {p.address ?? "No business address yet"}
                  {!p.joined && " · hasn’t accepted the invitation yet"}
                </span>
              </div>
              {!p.address && form?.person?.id !== p.id && (
                <button type="button" className="mail-btn" aria-label={`Give ${p.name} an address`} disabled={pending} onClick={() => open(p)}>
                  Give an address
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {form ? (
        <AddressForm key={form.person?.id ?? "new"} person={form.person} domain={domain} onCancel={close} onDone={done} />
      ) : (
        <div className="mail-shared-actions">
          <button type="button" className="mail-btn" data-kind="main" onClick={() => open()} disabled={pending}>
            Add a member of staff
          </button>
          {!people && (
            <button type="button" className="mail-btn" onClick={() => show()} disabled={pending}>
              {pending ? "Asking Lark…" : "Show everyone in Lark"}
            </button>
          )}
        </div>
      )}
      <Result state={state} />
    </div>
  );
}
