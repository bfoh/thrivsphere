"use client";

import * as React from "react";
import { checkMeetings } from "@/app/actions/meet";
import type { Check } from "@/lib/meet/admin-state";
import { Badge, Notice } from "./ui";

/** This page calling itself: two ends of one connection, carrying a word back and forth. */
class SelfCall {
  private readonly a: RTCPeerConnection;
  private readonly b: RTCPeerConnection;
  private readonly line: RTCDataChannel;

  constructor(servers: RTCIceServer[], relayed: boolean) {
    const config: RTCConfiguration = { iceServers: servers, iceTransportPolicy: relayed ? "relay" : "all" };
    this.a = new RTCPeerConnection(config);
    this.b = new RTCPeerConnection(config);
    this.a.onicecandidate = (e) => void this.b.addIceCandidate(e.candidate ?? undefined).catch(() => {});
    this.b.onicecandidate = (e) => void this.a.addIceCandidate(e.candidate ?? undefined).catch(() => {});
    this.b.ondatachannel = ({ channel }) => (channel.onmessage = (e) => channel.send(e.data));
    this.line = this.a.createDataChannel("check");
  }

  async introduce(restart = false) {
    await this.a.setLocalDescription(await this.a.createOffer({ iceRestart: restart }));
    await this.b.setRemoteDescription(this.a.localDescription!);
    await this.b.setLocalDescription();
    await this.a.setRemoteDescription(this.b.localDescription!);
  }

  /** Resolves when a word sent has come back. */
  echo(): Promise<void> {
    return new Promise((yes, no) => {
      const word = crypto.randomUUID();
      const timer = window.setTimeout(() => no(new Error("no echo")), 12_000);
      const send = () => this.line.send(word);
      this.line.onmessage = (e) => {
        if (e.data !== word) return;
        window.clearTimeout(timer);
        yes();
      };
      if (this.line.readyState === "open") send();
      else this.line.onopen = send;
    });
  }

  async kinds(): Promise<string[]> {
    const stats = await this.a.getStats();
    const out: string[] = [];
    stats.forEach((s) => {
      if (s.type !== "candidate-pair" || !s.nominated || s.state !== "succeeded") return;
      for (const id of [s.localCandidateId, s.remoteCandidateId]) out.push(stats.get(id)?.candidateType ?? "");
    });
    return out;
  }

  /** The names this connection is known by on the network. New ones mean it really did start afresh. */
  name() {
    return this.a.localDescription?.sdp.match(/a=ice-ufrag:(\S+)/)?.[1] ?? "";
  }

  close() {
    this.a.close();
    this.b.close();
  }
}

async function attempt(name: string, work: () => Promise<string>, help: string): Promise<Check> {
  const started = performance.now();
  try {
    return { name, ok: true, detail: await work(), ms: Math.round(performance.now() - started) };
  } catch {
    return { name, ok: false, detail: help };
  }
}

async function fromHere(servers: RTCIceServer[], found: (c: Check) => void) {
  if (typeof RTCPeerConnection === "undefined") return found({ name: "This browser", ok: false, detail: "It can't make video calls." });

  found(
    await attempt("Direct connection", async () => {
      const call = new SelfCall([], false);
      try {
        const back = call.echo();
        await call.introduce();
        await back;
        return "This browser can connect without a relay.";
      } finally {
        call.close();
      }
    }, "This browser couldn't connect without a relay. A privacy extension or a company network may be stopping it.")
  );

  if (!servers.length) return;
  const call = new SelfCall(servers, true);
  try {
    const relayed = await attempt("Relay-only connection", async () => {
      const back = call.echo();
      await call.introduce();
      await back;
      const kinds = await call.kinds();
      if (!kinds.length || kinds.some((k) => k !== "relay")) throw new Error("not relayed");
      return "Connected through Cloudflare's relay at both ends, and by no other way.";
    }, "The relay gave a pass but nothing came through it. This network may be blocking it; try another, such as a phone's.");
    found(relayed);
    if (!relayed.ok) return;
    found(
      await attempt("Recovering a connection", async () => {
        const before = call.name();
        await call.introduce(true);
        await call.echo();
        if (call.name() === before) throw new Error("same");
        return "Found a fresh route without hanging up.";
      }, "It couldn't find a fresh route once connected.")
    );
  } finally {
    call.close();
  }
}

export function MeetChecks() {
  const [checks, setChecks] = React.useState<Check[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setChecks([]);
    try {
      const { checks, servers, error } = await checkMeetings();
      if (error) return setError(error);
      setChecks(checks);
      await fromHere(servers, (c) => setChecks((all) => [...all, c]));
    } catch {
      setError("The test couldn't be run. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div>
        <button type="button" className="pill pill-teal" style={{ padding: "10px 20px", fontSize: 13.5 }} onClick={() => void run()} disabled={busy}>
          {busy ? "Testing…" : "Run the tests"}
        </button>
      </div>
      {error && <Notice tone="danger" live>{error}</Notice>}
      <ul className="adm-calls" style={{ marginTop: 0 }} aria-live="polite" aria-busy={busy}>
        {checks.map((c) => (
          <li key={c.name}>
            <div style={{ width: 112 }}>
              <Badge tone={c.ok === null ? "neutral" : c.ok ? "ok" : "danger"}>{c.ok === null ? "Skipped" : c.ok ? "Working" : "Not working"}</Badge>
            </div>
            <span>
              <strong>{c.name}</strong>
              <span className="adm-hint" style={{ display: "block" }}>
                {c.detail}
                {c.ok && c.ms !== undefined && ` ${(c.ms / 1000).toFixed(1)} seconds.`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="adm-hint" style={{ margin: 0 }}>
        The camera and microphone, and moving a call from one service to the other, are tested in a call itself: start a team call above and open it on two devices.
      </p>
    </div>
  );
}
