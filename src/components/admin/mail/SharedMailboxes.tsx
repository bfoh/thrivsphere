"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { addShared, changeSharedAccess, findSharedMailboxes, removeShared, type MailActionState } from "@/app/actions/mail";
import { ConfirmDialog } from "./ConfirmDialog";

/** The founder's controls for shared mailboxes. Every action is checked again on the server. */

const idle: MailActionState = { status: "idle", message: "" };

function Result({ state }: { state: MailActionState }) {
  if (!state.message) return null;
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "adm-error" : "adm-hint"}>
      {state.message}
    </p>
  );
}

type Box = { id: string; address: string; name: string; members: string[] };
type Staff = { id: string; name: string; connected: boolean };

export function SharedMailboxCard({ box, staff }: { box: Box; staff: Staff[] }) {
  const router = useRouter();
  const [state, setState] = React.useState(idle);
  const [asking, setAsking] = React.useState(false);
  const [pending, start] = React.useTransition();
  const act = (work: () => Promise<MailActionState>) =>
    start(async () => {
      setState(await work());
      setAsking(false);
      router.refresh();
    });
  return (
    <section className="mail-shared" aria-label={box.address}>
      <div className="mail-shared-head">
        <div>
          <strong>{box.name}</strong>
          <span>{box.address}</span>
        </div>
        <button type="button" className="mail-btn" onClick={() => setAsking(true)} disabled={pending}>
          Remove
        </button>
      </div>
      <fieldset disabled={pending}>
        <legend>Who can use it</legend>
        {staff.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={box.members.includes(s.id)} onChange={(e) => act(() => changeSharedAccess({ mailboxId: box.id, userId: s.id, allowed: e.target.checked }))} />
            <span>{s.name}</span>
            {!s.connected && <small>hasn&rsquo;t connected Lark yet</small>}
          </label>
        ))}
      </fieldset>
      <Result state={state} />
      {asking && (
        <ConfirmDialog title={`Stop using ${box.address} here?`} confirm="Remove" busy={pending} onConfirm={() => act(() => removeShared(box.id))} onClose={() => setAsking(false)}>
          Nobody will be able to open it in the back office, and the record of who handled what is deleted. The mailbox and its email stay in Lark.
        </ConfirmDialog>
      )}
    </section>
  );
}

export function AddSharedMailbox() {
  const router = useRouter();
  const [found, setFound] = React.useState<string[] | null>(null);
  const [looked, setLooked] = React.useState(idle);
  const [pending, start] = React.useTransition();
  const [state, action, adding] = React.useActionState(async (prev: MailActionState, fd: FormData) => {
    const r = await addShared(prev, fd);
    if (r.status === "ok") {
      setFound(null);
      router.refresh();
    }
    return r;
  }, idle);
  const look = () =>
    start(async () => {
      const r = await findSharedMailboxes();
      setLooked(r);
      setFound(r.addresses.length > 0 ? r.addresses : null);
    });
  return (
    <div>
      {found ? (
        <form action={action} className="mail-add">
          <div>
            <label className="adm-label" htmlFor="shared-address">
              Mailbox in Lark
            </label>
            <select id="shared-address" name="address" style={{ width: "100%" }}>
              {found.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="adm-label" htmlFor="shared-name">
              Name people see
            </label>
            <input id="shared-name" name="name" required maxLength={80} defaultValue="ThriveSphere Wellbeing" style={{ width: "100%" }} />
          </div>
          <button className="mail-btn" data-kind="main" disabled={adding}>
            {adding ? "Adding…" : "Add mailbox"}
          </button>
        </form>
      ) : (
        <button type="button" className="mail-btn" onClick={look} disabled={pending}>
          {pending ? "Asking Lark…" : "Add a shared mailbox"}
        </button>
      )}
      {!found && <Result state={looked} />}
      <Result state={state} />
    </div>
  );
}
