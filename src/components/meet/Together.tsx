"use client";

import * as React from "react";
import type { Call } from "./call";
import { BREATHS, PROMPT_LIMIT, SENSES, SENSE_SECONDS, breathAt, lasts, type Activity, type Breath, type Together as State } from "./activities";
import { Dialog, Icon, lengthOf } from "./ui";

/** Something being done together, over the pictures. Anyone can put it away for themselves. */
export function Together({ state, call, host, myId }: { state: NonNullable<State>; call: Call; host: boolean; myId: string }) {
  const [away, setAway] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const { what } = state;
  const total = lasts(what);
  React.useEffect(() => {
    const tick = () => setElapsed(Date.now() - state.began);
    const t = setInterval(tick, what.k === "breathe" ? 100 : 500);
    return () => clearInterval(t);
  }, [state.began, what.k]);
  const done = total !== null && elapsed >= total;
  if (away) {
    return <button type="button" className="tm-together-back tm-btn" onClick={() => setAway(false)}>Back to the {what.k === "poll" ? "question" : what.k === "words" ? "note" : "exercise"}</button>;
  }
  return (
    <section className="tm-together" aria-label="Doing this together" data-kind={what.k}>
      {done ? (
        <p className="tm-together-say" role="status">That&apos;s the end. Take your time coming back.</p>
      ) : what.k === "breathe" ? (
        <Breathing breath={what.breath} elapsed={elapsed} />
      ) : what.k === "quiet" ? (
        <><p className="tm-together-say">A few quiet minutes</p><time aria-label="Time left">{lengthOf((total ?? 0) - elapsed)}</time></>
      ) : what.k === "senses" ? (
        <><p className="tm-together-say" role="status">{SENSES[Math.min(SENSES.length - 1, Math.floor(elapsed / 1000 / SENSE_SECONDS))]}</p><p className="tm-together-hint">Say them aloud or keep them to yourself.</p></>
      ) : what.k === "words" ? (
        <p className="tm-together-words">{what.text}</p>
      ) : (
        <Poll state={state} call={call} myId={myId} />
      )}
      {total !== null && !done && what.k !== "quiet" && <p className="tm-together-hint">{lengthOf(total - elapsed)} left</p>}
      <div className="tm-row">
        {host ? <button type="button" className="tm-btn" onClick={() => call.stopTogether()}>Finish for everyone</button> : null}
        <button type="button" className="tm-btn" onClick={() => setAway(true)}>{host ? "Hide for me" : "Step out of this"}</button>
      </div>
    </section>
  );
}

function Breathing({ breath, elapsed }: { breath: Breath; elapsed: number }) {
  const { say, left, full } = breathAt(breath, elapsed);
  return (
    <div className="tm-lungs">
      <i aria-hidden style={{ "--full": full.toFixed(3) } as React.CSSProperties} />
      <p><strong role="status">{say}</strong><span aria-hidden>{left}</span></p>
    </div>
  );
}

function Poll({ state, call, myId }: { state: NonNullable<State>; call: Call; myId: string }) {
  if (state.what.k !== "poll") return null;
  const votes = Object.values(state.votes);
  const mine = state.votes[myId];
  return (
    <fieldset className="tm-poll">
      <legend>{state.what.question}</legend>
      {state.what.options.map((o, i) => {
        const n = votes.filter((v) => v === i).length;
        return (
          <label key={i}>
            <input type="radio" name="poll" checked={mine === i} onChange={() => call.vote(i)} />
            <span>{o}</span>
            {mine !== undefined && <small>{n}</small>}
          </label>
        );
      })}
      <p className="tm-together-hint">Everyone here can see the answers. Nothing is saved.</p>
    </fieldset>
  );
}

const CHOICES: { id: string; label: string; hint: string; what: (minutes: number) => Activity; timed: boolean }[] = [
  ...(Object.keys(BREATHS) as Breath[]).map((b) => ({ id: b, label: BREATHS[b].label, hint: BREATHS[b].hint, what: (minutes: number): Activity => ({ k: "breathe", breath: b, minutes }), timed: true })),
  { id: "quiet", label: "Quiet timer", hint: "Sit or stretch in silence for a while", what: (minutes) => ({ k: "quiet", minutes }), timed: true },
  { id: "senses", label: "Five senses", hint: "Notice what is around you, one sense at a time", what: () => ({ k: "senses" }), timed: false },
];

/** For hosts: choose what to do together. It starts on everyone's screen at once. */
export function StartTogether({ open, onClose, call }: { open: boolean; onClose: () => void; call: Call }) {
  const [minutes, setMinutes] = React.useState(2);
  const [words, setWords] = React.useState("");
  const [question, setQuestion] = React.useState("");
  const [options, setOptions] = React.useState("");
  const list = options.split("\n").map((o) => o.trim()).filter(Boolean).slice(0, 6);
  const go = (what: Activity) => {
    call.begin(what);
    onClose();
  };
  return (
    <Dialog open={open} onClose={onClose} title="Do something together">
      <div className="tm-form">
        <label htmlFor="together-minutes">For how long</label>
        <select id="together-minutes" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[1, 2, 3, 5, 10].map((m) => <option key={m} value={m}>{m} minute{m === 1 ? "" : "s"}</option>)}</select>
        <div className="tm-choices">
          {CHOICES.map((c) => (
            <button key={c.id} type="button" onClick={() => go(c.what(minutes))}><Icon name={c.id === "quiet" ? "clock" : c.id === "senses" ? "focus" : "breath"} /><span>{c.label}<small>{c.hint}{c.timed ? "" : ". Two and a half minutes"}</small></span></button>
          ))}
        </div>
      </div>
      <form className="tm-form" onSubmit={(e) => { e.preventDefault(); go({ k: "words", text: words.trim() }); setWords(""); }}>
        <label htmlFor="together-words">Show a few words to everyone</label>
        <textarea id="together-words" rows={2} maxLength={PROMPT_LIMIT} value={words} onChange={(e) => setWords(e.target.value)} />
        <button className="tm-btn" disabled={!words.trim()}>Show it</button>
      </form>
      <form className="tm-form" onSubmit={(e) => { e.preventDefault(); go({ k: "poll", question: question.trim(), options: list.map((o) => o.slice(0, 80)) }); setQuestion(""); setOptions(""); }}>
        <label htmlFor="together-question">Ask a quick question</label>
        <input id="together-question" maxLength={PROMPT_LIMIT} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <label htmlFor="together-options">Answers to choose from <small>One on each line, two to six</small></label>
        <textarea id="together-options" rows={3} maxLength={600} value={options} onChange={(e) => setOptions(e.target.value)} />
        <button className="tm-btn" disabled={!question.trim() || list.length < 2}>Ask everyone</button>
      </form>
      <p className="tm-fine">It appears on everyone&apos;s screen. They can step out of it whenever they like, and nothing is saved.</p>
    </Dialog>
  );
}
