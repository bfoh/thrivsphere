"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { addShared, changeSharedAccess, createShared, findSharedMailboxes, removeShared, type MailActionState } from "@/app/actions/mail";
import { ConfirmDialog } from "./ConfirmDialog";
import { useKeptEntries } from "@/components/useKeptEntries";

/** The founder's controls for shared mailboxes. Every action is checked again on the server. */

const idle: MailActionState = { status: "idle", message: "" };

export function Result({ state }: { state: MailActionState }) {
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

function CreateForm({ staff, me, domain, onDone, onCancel }: { staff: Staff[]; me: string; domain: string; onDone: (r: MailActionState) => void; onCancel: () => void }) {
  const id = React.useId();
  const [local, setLocal] = React.useState("");
  const [name, setName] = React.useState("ThriveSphere Wellbeing");
  const [chosen, setChosen] = React.useState([me]);
  const [asking, setAsking] = React.useState(false);
  const [state, setState] = React.useState(idle);
  const [pending, start] = React.useTransition();
  const address = `${local.trim().toLowerCase()}@${domain}`;
  const create = () =>
    start(async () => {
      const r = await createShared({ localPart: local, name, userIds: chosen });
      setAsking(false);
      if (r.status === "ok") onDone(r);
      else setState(r);
    });
  return (
    <form
      className="mail-shared"
      onSubmit={(e) => {
        e.preventDefault();
        setState(chosen.length > 0 ? idle : { status: "error", message: "Choose at least one person who can use it." });
        if (chosen.length > 0) setAsking(true);
      }}
    >
      <div className="mail-signature-fields">
        <div>
          <label className="adm-label" htmlFor={`${id}-address`}>
            New address
          </label>
          <div className="mail-address">
            <input id={`${id}-address`} value={local} onChange={(e) => setLocal(e.target.value)} required maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="info" aria-describedby={`${id}-domain`} />
            <span id={`${id}-domain`}>@{domain}</span>
          </div>
        </div>
        <div>
          <label className="adm-label" htmlFor={`${id}-name`}>
            Name people see
          </label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} style={{ width: "100%" }} />
        </div>
      </div>
      <fieldset>
        <legend>Who can use it</legend>
        {staff.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} />
            <span>{s.name}</span>
            {!s.connected && <small>hasn&rsquo;t connected Lark yet</small>}
          </label>
        ))}
      </fieldset>
      <div className="mail-shared-actions">
        <button type="button" className="mail-btn" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <button className="mail-btn" data-kind="main" disabled={pending}>
          Create mailbox
        </button>
      </div>
      <Result state={state} />
      {asking && (
        <ConfirmDialog title={`Create ${address}?`} confirm={pending ? "Creating…" : "Create"} busy={pending} onConfirm={create} onClose={() => setAsking(false)}>
          This makes a real email address in Lark for {staff.filter((s) => chosen.includes(s.id)).map((s) => s.name).join(", ")}. It can only be deleted in the Lark Admin Console.
        </ConfirmDialog>
      )}
    </form>
  );
}

export function AddSharedMailbox({ staff, me, domain }: { staff: Staff[]; me: string; domain: string }) {
  const [creating, setCreating] = React.useState(false);
  const router = useRouter();
  const [found, setFound] = React.useState<string[] | null>(null);
  const [looked, setLooked] = React.useState(idle);
  const [pending, start] = React.useTransition();
  const { state, pending: adding, form } = useKeptEntries(async (prev: MailActionState, fd: FormData) => {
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
  if (creating) {
    return (
      <CreateForm
        staff={staff}
        me={me}
        domain={domain}
        onCancel={() => setCreating(false)}
        onDone={(r) => {
          setCreating(false);
          setLooked(r);
          router.refresh();
        }}
      />
    );
  }
  return (
    <div>
      {found ? (
        <form {...form} className="mail-add">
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
        <div className="mail-shared-actions">
          <button type="button" className="mail-btn" data-kind="main" onClick={() => setCreating(true)} disabled={pending}>
            Create a shared mailbox
          </button>
          <button type="button" className="mail-btn" onClick={look} disabled={pending}>
            {pending ? "Asking Lark…" : "Add one that’s already in Lark"}
          </button>
        </div>
      )}
      {!found && <Result state={looked} />}
      <Result state={state} />
    </div>
  );
}
