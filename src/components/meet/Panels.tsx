"use client";

import * as React from "react";
import { assignWorksheet } from "@/app/actions/worksheets";
import { initialResourceState } from "@/lib/resources-state";
import type { Requests } from "@/lib/meet/http";
import type { Person } from "@/lib/meet/service";
import type { OkSnapshot } from "./api";
import type { Call, ChatItem } from "./call";
import { CHAT_LIMIT } from "./call";
import type { Member } from "./engine";
import type { NotesStatus, PrivateNotes } from "./notes";
import { ACCEPT, isImage, sizeLabel } from "./files";
import { Dialog, Icon, IconButton, Menu, MenuItem, Switch, initials, timeOf } from "./ui";
import { Signal } from "./Stage";
import { useKeptEntries } from "@/components/useKeptEntries";

export type HostRequest = Requests["host"];
export type DoHost = (r: HostRequest) => Promise<(OkSnapshot & { token?: string }) | null>;
export type SheetChoice = { key: string; title: string };

/* ----------------------------------------------------------------- chat */

/** Web addresses become links; everything else stays exactly as typed. */
function Linked({ text }: { text: string }) {
  return text.split(/(https:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a> : part
  );
}

export function ChatPanel({ call, chat, people, myId, allowed }: { call: Call; chat: ChatItem[]; people: Map<string, Person>; myId: string; allowed: boolean }) {
  const [text, setText] = React.useState("");
  const [over, setOver] = React.useState(false);
  const end = React.useRef<HTMLDivElement>(null);
  const file = React.useRef<HTMLInputElement>(null);
  // How many had been seen when they scrolled up to read something, or null while at the bottom.
  const [seen, setSeen] = React.useState<number | null>(null);
  const reading = seen !== null;
  const latest = chat.at(-1)?.from === myId;
  React.useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would
    // take for a clean-up function. Someone reading back isn't pulled away.
    if (!reading || latest) {
      end.current?.scrollIntoView({ block: "end" });
    }
  }, [chat.length, reading, latest]);
  const fresh = seen === null ? 0 : Math.max(0, chat.length - seen);
  const send = async () => {
    const t = text;
    if (!t.trim()) return;
    setText("");
    try {
      await call.say(t);
    } catch (err) {
      setText(t);
      call.notify((err as Error).message, { tone: "warn" });
    }
  };
  return (
    <div
      className="tm-chat"
      data-over={over || undefined}
      onDragOver={(e) => { if (allowed) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!allowed) return;
        e.preventDefault();
        setOver(false);
        for (const f of [...e.dataTransfer.files].slice(0, 3)) void call.sendFile(f);
      }}
    >
      <p className="tm-fine">Messages and files last only as long as the meeting. They are not saved, and someone who joins later won&apos;t see earlier ones.</p>
      <div className="tm-messages" role="log" aria-label="Messages" onScroll={(e) => { const d = e.currentTarget; const up = d.scrollHeight - d.scrollTop - d.clientHeight > 90; setSeen((s) => (up ? (s ?? chat.length) : null)); }}>
        {chat.length === 0 && <p className="tm-empty">No messages yet.</p>}
        {chat.map((m, i) => {
          const mine = m.from === myId;
          const first = chat[i - 1]?.from !== m.from || m.at - chat[i - 1].at > 180_000;
          return (
            <div key={m.id} className="tm-message" data-mine={mine || undefined}>
              {first && <header>{mine ? "You" : (people.get(m.from)?.name ?? "Guest")} <time>{timeOf(m.at)}</time></header>}
              {m.kind === "text" ? <p><Linked text={m.text} /></p> : <FileItem item={m} />}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {reading && <button type="button" className="tm-btn tm-latest" onClick={() => end.current?.scrollIntoView({ block: "end" })}>{fresh ? `${fresh} new message${fresh === 1 ? "" : "s"}` : "Go to the latest"}</button>}
      {allowed ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <IconButton icon="clip" label="Send a file" size={19} tone="plain" onClick={() => file.current?.click()} />
          <input ref={file} type="file" accept={ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void call.sendFile(f); }} />
          <textarea
            rows={1}
            value={text}
            maxLength={CHAT_LIMIT}
            aria-label="Message everyone"
            placeholder="Message everyone"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          />
          <button className="tm-round" data-tone="on" aria-label="Send" disabled={!text.trim()}><Icon name="send" size={18} /></button>
        </form>
      ) : (
        <p className="tm-off">The host has turned chat off.</p>
      )}
    </div>
  );
}

function FileItem({ item }: { item: Extract<ChatItem, { kind: "file" }> }) {
  return (
    <div className="tm-file">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {item.url && isImage(item.name) && !item.failed && <img src={item.url} alt={`Picture: ${item.name}`} />}
      <div>
        <Icon name="note" size={18} />
        <span>{item.name}<small>{item.failed ?? (item.progress < 1 ? `${Math.round(item.progress * 100)}% of ${sizeLabel(item.size)}` : sizeLabel(item.size))}</small></span>
        {item.url && item.progress >= 1 && !item.failed && <a href={item.url} download={item.name} aria-label={`Save ${item.name}`}><Icon name="download" size={18} /></a>}
      </div>
      {!item.failed && item.progress < 1 && <progress value={item.progress} max={1} aria-label="Sending" />}
    </div>
  );
}

/* --------------------------------------------------------------- people */

/** "waiting 4 min", for whoever is at the door. */
export const waited = (ms: number) => (ms < 60_000 ? "just arrived" : `waiting ${Math.floor(ms / 60_000)} min`);

export function PeoplePanel({ snap, now, live, myId, doHost, publicId, onCopied }: { snap: OkSnapshot; now: number; live: Member[]; myId: string; doHost: DoHost; publicId: string; onCopied: (text: string) => void }) {
  const people = new Map((snap.people ?? []).map((p) => [p.id, p]));
  const host = snap.host;
  const isHost = snap.role === "host";
  const [inviting, setInviting] = React.useState(false);
  return (
    <div className="tm-people">
      {host && host.waiting.length > 0 && (
        <section aria-label="Waiting to come in">
          <h3>Waiting to come in</h3>
          <ul>
            {host.waiting.map((w) => (
              <li key={w.id}>
                <span className="tm-dot">{initials(w.name)}</span>
                <span>{w.name}<small>{w.role === "guest" ? "Guest" : snap.kind === "team" ? "Colleague" : "Client"}, {waited(now - Date.parse(w.since))}</small></span>
                <button type="button" className="tm-btn tm-btn-main" onClick={() => void doHost({ do: "admit", id: w.id })}>Let in</button>
                <button type="button" className="tm-btn" onClick={() => void doHost({ do: "reject", id: w.id })}>Not now</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="In the meeting">
        <h3>In the meeting <span>{live.length}</span></h3>
        <ul>
          {live.map((p) => <PersonRow key={p.id} member={p} person={people.get(p.id)} me={p.id === myId} snap={snap} doHost={doHost} />)}
        </ul>
      </section>
      {host && (
        <>
          <section aria-label="Invitations">
            <h3>Invite</h3>
            {host.guestsAllowed ? <button type="button" className="tm-btn" onClick={() => setInviting(true)}><Icon name="link" size={18} /> Invite a guest</button> : <p className="tm-fine">Guests are switched off in the settings.</p>}
            {snap.kind === "team" && (
              <button type="button" className="tm-btn" onClick={() => void navigator.clipboard.writeText(`${location.origin}/meet/${publicId}`).then(() => onCopied("Link copied. Colleagues sign in to use it."))}><Icon name="link" size={18} /> Copy link for colleagues</button>
            )}
            {host.guests.length > 0 && (
              <ul>
                {host.guests.map((g) => (
                  <li key={g.id}>
                    <span className="tm-dot">{initials(g.name)}</span>
                    <span>{g.name}<small>{g.opened ? "Opened the link" : "Not opened yet"}</small></span>
                    <button type="button" className="tm-btn" onClick={() => void doHost({ do: "uninvite", id: g.id })}>Withdraw</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Host controls">
            <h3>For everyone else</h3>
            <Switch label="Lock the meeting" hint="Nobody new can ask to come in" on={snap.locked} onChange={(on) => doHost({ do: "lock", on })} />
            <Switch label="Screen sharing" on={host.shareEnabled} onChange={(share) => doHost({ do: "permit", share })} />
            <Switch label="Chat, files, reactions and drawing" on={host.chatEnabled} onChange={(chat) => doHost({ do: "permit", chat })} />
          </section>
          <Invite open={inviting} onClose={() => setInviting(false)} doHost={doHost} publicId={publicId} until={snap.closesAt} isHost={isHost} />
        </>
      )}
    </div>
  );
}

function PersonRow({ member, person, me, snap, doHost }: { member: Member; person: Person | undefined; me: boolean; snap: OkSnapshot; doHost: DoHost }) {
  const { id } = member;
  const micOff = !member.mic;
  const camOff = !member.camera && !member.held;
  const actOn = !me && !!snap.host && !!person && person.role !== "host" && (snap.role === "host" || person.role !== "cohost");
  const role = !person ? "" : person.role === "host" ? "Host" : person.role === "cohost" ? "Co-host" : person.role === "guest" ? "Guest" : snap.kind === "team" ? "" : "Client";
  return (
    <li>
      <span className="tm-dot">{initials(person?.name ?? "")}</span>
      <span>{person?.name ?? "Joining…"}{me && " (you)"}<small>{role}{person?.hand ? `${role ? ", " : ""}hand raised` : ""}</small></span>
      <Signal signal={member.signal} />
      <span className="tm-state" role="img" aria-label={micOff ? "Microphone off" : "Microphone on"} data-off={micOff || undefined}><Icon name={micOff ? "micOff" : "mic"} size={17} /></span>
      <span className="tm-state" role="img" aria-label={camOff ? "Camera off" : "Camera on"} data-off={camOff || undefined}><Icon name={camOff ? "cameraOff" : "camera"} size={17} /></span>
      {actOn && person && (
        <Menu align="end" button={(p) => <IconButton {...p} icon="more" label={`Options for ${person.name}`} size={18} tone="plain" />}>
          {(close) => {
            const run = (r: HostRequest) => () => { close(); void doHost(r); };
            return (
              <>
                {micOff ? <MenuItem icon="mic" label="Ask to unmute" hint="They choose whether to" onClick={run({ do: "ask", id, source: "mic" })} /> : <MenuItem icon="micOff" label="Mute" onClick={run({ do: "mute", id, source: "mic" })} />}
                {camOff ? <MenuItem icon="camera" label="Ask to turn camera on" hint="They choose whether to" onClick={run({ do: "ask", id, source: "camera" })} /> : <MenuItem icon="cameraOff" label="Turn camera off" onClick={run({ do: "mute", id, source: "camera" })} />}
                {person.hand && <MenuItem icon="hand" label="Lower hand" onClick={run({ do: "lower_hand", id })} />}
                {person.role !== "cohost" && <MenuItem icon="screen" label="May share their screen" checked={person.share} onClick={run({ do: "permit", id, share: !person.share })} />}
                {person.role !== "cohost" && <MenuItem icon="chat" label="May use chat and drawing" checked={person.chat} onClick={run({ do: "permit", id, chat: !person.chat })} />}
                {snap.role === "host" && person.staff && <MenuItem icon="people" label="Co-host" hint="Helps you run the meeting" checked={person.role === "cohost"} onClick={run({ do: "cohost", id, on: person.role !== "cohost" })} />}
                <MenuItem icon="leave" label="Remove from the meeting" danger onClick={run({ do: "remove", id })} />
              </>
            );
          }}
        </Menu>
      )}
    </li>
  );
}

/** The link is shown once. We keep no copy that could be read again. */
function Invite({ open, onClose, doHost, publicId, until, isHost }: { open: boolean; onClose: () => void; doHost: DoHost; publicId: string; until: string; isHost: boolean }) {
  const [name, setName] = React.useState("");
  const [link, setLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const close = () => {
    setName("");
    setLink(null);
    setCopied(false);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title="Invite a guest">
      {link ? (
        <div className="tm-form">
          <p>Send this to {name.trim()} yourself. It works on one device, until {timeOf(until)}, and they&apos;ll still wait for you to let them in.</p>
          <input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} />
          <button type="button" className="pill pill-teal" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button>
          <p className="tm-fine">This is the only time it&apos;s shown. If it&apos;s lost, withdraw it and make another.</p>
        </div>
      ) : (
        <form
          className="tm-form"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void doHost({ do: "invite", name }).then((r) => {
              setBusy(false);
              if (r?.token) setLink(`${location.origin}/meet/${publicId}#i=${r.token}`);
            });
          }}
        >
          <p>For someone without a ThriveSphere account, such as an interpreter or a family member.{isHost && " Make sure your client is happy for them to join."}</p>
          <label htmlFor="guest-name">Their name</label>
          <input id="guest-name" value={name} maxLength={60} required autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <button className="pill pill-teal" disabled={busy || !name.trim()}>{busy ? "Making the link…" : "Make their link"}</button>
        </form>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------- practitioner only */

const STATUS: Record<NotesStatus, string> = { opening: "Opening…", saved: "Saved", typing: "Typing…", saving: "Saving…", offline: "Not saved yet. Trying again…", conflict: "Changed in another window", filed: "On the client's record" };

export function Notes({ panel: { draft, state }, rows = 10 }: { panel: PrivateNotes; rows?: number }) {
  return (
    <div className="tm-notes">
      <label htmlFor="private-notes">Private notes <span role="status" data-state={state.status}>{STATUS[state.status]}</span></label>
      <textarea id="private-notes" rows={rows} maxLength={20_000} value={state.notes} disabled={!state.loaded} placeholder="Only you can see these." onChange={(e) => draft.type(e.target.value)} />
      {state.status === "conflict" && <p className="tm-error">These notes were changed in another window. Copy anything you need, then <button type="button" onClick={() => void draft.load()}>load the newer version</button>.</p>}
    </div>
  );
}

const SPACE = { yes: "Somewhere private", partly: "Partly private", no: "Not somewhere private" };

export function SessionPanel({ snap, panel, sheets, doHost, now, sharing, onTogether }: { snap: OkSnapshot; panel: PrivateNotes; sheets: SheetChoice[]; doHost: DoHost; now: number; sharing: boolean; onTogether: (() => void) | null }) {
  // Sharing a whole screen would show these to whoever is watching.
  const [shownAnyway, setShownAnyway] = React.useState(false);
  const ends = Date.parse(snap.endsAt);
  const left = Math.ceil((ends - now) / 60_000);
  const next = snap.host?.nextAt;
  // Sent before you came in, or changed while they waited: always the latest.
  const sent = !!snap.host?.hasCheckin;
  const { draft } = panel;
  React.useEffect(() => {
    if (sent) void draft.loadCheckin();
  }, [sent, draft]);
  return (
    <div className="tm-session">
      <section aria-label="Time">
        <h3>Time</h3>
        <p className="tm-left" data-soon={left <= 5 || undefined}>{left > 0 ? <><strong>{left}</strong> minute{left === 1 ? "" : "s"} left</> : <><strong>{Math.abs(left)}</strong> minute{left === -1 ? "" : "s"} over</>}<small>Planned to end at {timeOf(snap.endsAt)}{next ? `. Your next session is at ${timeOf(next)}` : ""}</small></p>
        <div className="tm-row">{[5, 10, 15].map((m) => <button key={m} type="button" className="tm-btn" onClick={() => void doHost({ do: "extend", minutes: m })}>Add {m} min</button>)}</div>
        <p className="tm-fine">Only you can see this countdown.</p>
      </section>
      {onTogether && (
        <section aria-label="Together">
          <h3>Together</h3>
          <button type="button" className="tm-btn" onClick={onTogether}><Icon name="breath" size={18} /> Breathing, a quiet timer, a question</button>
        </section>
      )}
      {snap.kind === "session" && sharing && !shownAnyway && (
        <section aria-label="Private notes hidden">
          <h3>Your notes are hidden</h3>
          <p className="tm-fine">You&apos;re sharing your screen, and anything on it could be seen. Stop sharing to see them again.</p>
          <button type="button" className="tm-btn" onClick={() => setShownAnyway(true)}>Show them anyway</button>
        </section>
      )}
      {snap.kind === "session" && (!sharing || shownAnyway) && (
        <>
          <section aria-label="Check-in">
            <h3>Check-in</h3>
            {panel.state.checkin ? (
              <blockquote>{panel.state.checkin.privateSpace && <strong>{SPACE[panel.state.checkin.privateSpace]}</strong>}{panel.state.checkin.text}</blockquote>
            ) : (
              <p className="tm-fine">{sent ? "Opening…" : "Your client hasn't sent one."}</p>
            )}
          </section>
          <section aria-label="Notes"><Notes panel={panel} /></section>
          {snap.host?.clientId && sheets.length > 0 && <SetWorksheet clientId={snap.host.clientId} appointmentId={snap.host.appointmentId} sheets={sheets} />}
        </>
      )}
    </div>
  );
}

function SetWorksheet({ clientId, appointmentId, sheets }: { clientId: string; appointmentId: string | null; sheets: SheetChoice[] }) {
  const { state, pending, form } = useKeptEntries(assignWorksheet, initialResourceState);
  return (
    <section aria-label="Set a worksheet">
      <h3>Set a worksheet</h3>
      <form {...form} className="tm-form">
        <input type="hidden" name="clientId" value={clientId} />
        <input type="hidden" name="appointmentId" value={appointmentId ?? ""} />
        <select name="templateKey" aria-label="Worksheet" defaultValue="">
          <option value="" disabled>Choose a worksheet</option>
          {sheets.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}
        </select>
        <button className="tm-btn" disabled={pending}>{pending ? "Setting…" : "Set for this client"}</button>
        <p role="status" className={state.status === "error" ? "tm-error" : "tm-fine"}>{state.status === "idle" ? "It appears in their account straight away." : state.message}</p>
      </form>
    </section>
  );
}
