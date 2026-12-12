"use client";

import * as React from "react";
import { StatusButtons } from "@/components/admin/AppointmentActions";
import { post, type OkSnapshot } from "./api";
import type { Over } from "./call";
import { Notes } from "./Panels";
import type { PrivateNotes } from "./notes";
import { Icon } from "./ui";

const WORDS: Record<Over, { title: string; text: string }> = {
  left: { title: "You've left the meeting", text: "Your camera and microphone are off." },
  ended: { title: "The meeting has ended", text: "Your camera and microphone are off." },
  removed: { title: "You're no longer in the meeting", text: "The host took you out, or your invitation was withdrawn. You can ask to come back in." },
  elsewhere: { title: "You joined from somewhere else", text: "This meeting is now open on another of your devices or tabs, so we've closed it here." },
  closed: { title: "The meeting is closed", text: "" },
  lost: { title: "We couldn't reconnect you", text: "Check your internet connection, then try again." },
  insecure: { title: "This browser can't join securely", text: "This meeting is end-to-end encrypted, which this browser can't do. Please use an up-to-date Chrome, Edge, Safari or Firefox. If you opened this inside another app, open it in your browser instead." },
};

const ISSUES = [["sound", "Sound"], ["picture", "Picture"], ["joining", "Getting in"], ["dropped", "It dropped out"], ["screen", "Screen sharing"], ["other", "Something else"]] as const;

/** Afterwards: back in if it was a slip, and each person's own last few things. */
export function After({ id, over, message, snap, panel, onBack, onReopen }: { id: string; over: Over; message: string | null; snap: OkSnapshot; panel: PrivateNotes; onBack: () => void; onReopen: () => void }) {
  const open = snap.phase === "open";
  const host = snap.role === "host";
  const [backup, setBackup] = React.useState<string | null>(null);
  const words = over === "lost" && !open ? WORDS.ended : WORDS[over];
  React.useEffect(() => {
    if (over !== "lost" && over !== "insecure") return;
    void post(id, "backup", {}).then((r) => setBackup(r.link), () => {});
  }, [id, over]);
  return (
    <main className="tm-after">
      <h1>{words.title}</h1>
      <p>{over === "removed" ? words.text : (message ?? words.text)}</p>
      <div className="tm-row">
        {open && over !== "insecure" && <button type="button" className="pill pill-teal" onClick={onBack}>{over === "removed" ? "Ask to come back" : over === "lost" ? "Try again" : "Rejoin"}</button>}
        {host && snap.host?.canReopen && <button type="button" className="tm-btn" onClick={onReopen}>Open it again</button>}
        {backup && <a className="tm-btn" href={backup} target="_blank" rel="noopener noreferrer">Use the backup room</a>}
      </div>

      {host && snap.kind === "session" ? <Finish snap={snap} panel={panel} /> : over !== "insecure" && over !== "elsewhere" && over !== "removed" && <Feedback id={id} />}

      {/* Plain links, not <Link>: each page is loaded with its own permissions, and only this one may use a camera. */}
      {/* eslint-disable @next/next/no-html-link-for-pages */}
      <nav className="tm-links" aria-label="Where next">
        {snap.role === "participant" && snap.kind === "session" && <><a href="/portal/book">Book another session</a><a href="/portal/worksheets">Your worksheets</a><a href="/portal">Your account</a></>}
        {host && snap.host?.clientId && <a href={`/admin/clients/${snap.host.clientId}`}>Open the client&apos;s record</a>}
        {(host || snap.kind === "team" || snap.role === "cohost") && <a href="/admin">Back office</a>}
      </nav>
    </main>
  );
}

/** The practitioner's last three things: the notes, what happened, and the next one. */
function Finish({ snap, panel }: { snap: OkSnapshot; panel: PrivateNotes }) {
  const [actions, setActions] = React.useState("");
  const [state, setState] = React.useState<"idle" | "saving" | string>("idle");
  const appointmentId = snap.host?.appointmentId;
  return (
    <div className="tm-cards">
      <section>
        <h2>Your notes</h2>
        {panel.state.status === "filed" ? (
          <p className="tm-good"><Icon name="check" size={18} /> On your client&apos;s record.</p>
        ) : (
          <form
            className="tm-form"
            onSubmit={(e) => {
              e.preventDefault();
              setState("saving");
              panel.draft.file(actions).then(() => setState("idle"), (err: Error) => setState(err.message));
            }}
          >
            <Notes panel={panel} rows={8} />
            <label htmlFor="agreed">What you agreed together <small>Optional</small></label>
            <textarea id="agreed" rows={2} maxLength={2000} value={actions} onChange={(e) => setActions(e.target.value)} />
            <button className="pill pill-teal" disabled={state === "saving" || !panel.state.notes.trim()}>{state === "saving" ? "Saving…" : "Save to the client's record"}</button>
            <p className={state !== "idle" && state !== "saving" ? "tm-error" : "tm-fine"} role="status">{state !== "idle" && state !== "saving" ? state : "Once saved, a note can't be changed, only added to. Until then it's kept here as a draft."}</p>
          </form>
        )}
      </section>
      {appointmentId && (
        <section>
          <h2>How did it go?</h2>
          <p className="tm-fine">Marks the appointment, as on the appointments page. Marking it closes this meeting.</p>
          <StatusButtons appointmentId={appointmentId} show={["completed", "no_show"]} />
        </section>
      )}
    </div>
  );
}

function Feedback({ id }: { id: string }) {
  const [rating, setRating] = React.useState(0);
  const [issues, setIssues] = React.useState<(typeof ISSUES)[number][0][]>([]);
  const [comment, setComment] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "sent" | string>("idle");
  if (state === "sent") return <p className="tm-good" role="status"><Icon name="check" size={18} /> Thank you. That helps us.</p>;
  return (
    <form
      className="tm-feedback"
      onSubmit={(e) => {
        e.preventDefault();
        setState("sending");
        post(id, "feedback", { rating, issues, comment }).then(() => setState("sent"), (err: Error) => setState(err.message));
      }}
    >
      <fieldset>
        <legend>How was the call itself?</legend>
        <div className="tm-stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} data-on={n <= rating || undefined}>
              <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} />
              <Icon name="star" size={30} /><span className="tm-sr">{n} out of 5</span>
            </label>
          ))}
        </div>
      </fieldset>
      {rating > 0 && (
        <>
          {rating < 5 && (
            <fieldset>
              <legend>What could have been better?</legend>
              <div className="tm-seg">
                {ISSUES.map(([v, l]) => <label key={v}><input type="checkbox" checked={issues.includes(v)} onChange={() => setIssues((i) => (i.includes(v) ? i.filter((x) => x !== v) : [...i, v]))} /><span>{l}</span></label>)}
              </div>
            </fieldset>
          )}
          <label htmlFor="feedback-more">Anything else about the call? <small>Optional. Please don&apos;t include anything personal.</small></label>
          <textarea id="feedback-more" rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
          <button className="pill pill-teal" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send"}</button>
          {state !== "idle" && state !== "sending" && <p className="tm-error" role="alert">{state}</p>}
        </>
      )}
    </form>
  );
}
