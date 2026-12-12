import type { Incoming, SignalKind } from "@/lib/meet/direct";
import type { IceServer } from "@/lib/meet/turn";

/**
 * One connection between two browsers, for a direct call.
 *
 * Sound and picture go straight from one to the other, encrypted with keys the
 * two browsers agree between themselves. Our server only passes on the messages
 * that let them find each other.
 *
 * There are four places for media, always in the same order and there from the
 * start: voice, camera, shared screen, the screen's sound. Muting, switching
 * cameras and sharing fill or empty a place, so the connection is agreed once
 * and then only touched again to find a new route.
 *
 * This is the "perfect negotiation" pattern: if both sides make an offer at the
 * same moment, the one that leads keeps its own and the other gives way.
 */

export const PLACES = ["mic", "camera", "screen", "screenSound"] as const;
export type Place = (typeof PLACES)[number];
const KIND = { mic: "audio", camera: "video", screen: "video", screenSound: "audio" } as const;

type Body = { n: number; d?: RTCSessionDescriptionInit; c?: RTCIceCandidateInit };

export type LinkEvents = {
  send(kind: SignalKind, body: string): void;
  /** The two can now hear each other, or no longer can. */
  state(s: RTCPeerConnectionState): void;
  /** The media places are ready to be filled. */
  ready(): void;
  /** The message channel opened. */
  open(): void;
  message(text: string): void;
  file(data: ArrayBuffer | string): void;
};

export class Link {
  readonly pc: RTCPeerConnection;
  readonly messages: RTCDataChannel;
  readonly files: RTCDataChannel;
  private senders: RTCRtpSender[] = [];
  private receivers: RTCRtpReceiver[] = [];
  private work: Promise<void> = Promise.resolve();
  private early: RTCIceCandidateInit[] = [];
  private making = false;
  private ignoring = false;
  private agreed = false;
  private count = 0;
  private last = 0;
  private closed = false;

  constructor(
    /** The other person, as our server names them, and the visit this connection is for. */
    readonly who: string,
    readonly their: string,
    private readonly lead: boolean,
    o: { ice: IceServer[]; relayOnly: boolean },
    private readonly on: LinkEvents
  ) {
    const pc = new RTCPeerConnection({ iceServers: o.ice, iceTransportPolicy: o.relayOnly ? "relay" : "all", bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
    this.pc = pc;
    // Agreed in advance on both sides, so neither has to wait for the other to open them.
    this.messages = pc.createDataChannel("messages", { negotiated: true, id: 0 });
    this.files = pc.createDataChannel("files", { negotiated: true, id: 1 });
    this.files.binaryType = "arraybuffer";
    this.messages.onopen = () => !this.closed && on.open();
    this.messages.onmessage = (e) => !this.closed && typeof e.data === "string" && on.message(e.data);
    this.files.onmessage = (e) => !this.closed && on.file(e.data);
    pc.onicecandidate = (e) => {
      if (e.candidate?.candidate) this.tell("ice", { c: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => !this.closed && on.state(pc.connectionState);
    // The one that doesn't lead has nothing to say until it has had an offer.
    pc.onnegotiationneeded = () => void ((lead || this.agreed) && this.offer());
    if (lead) {
      for (const p of PLACES) this.senders.push(pc.addTransceiver(KIND[p], { direction: "sendrecv" }).sender);
      this.receivers = pc.getTransceivers().map((t) => t.receiver);
      queueMicrotask(() => !this.closed && on.ready());
    }
  }

  private tell(kind: SignalKind, body: Omit<Body, "n">) {
    if (!this.closed) this.on.send(kind, JSON.stringify({ n: ++this.count, ...body }));
  }

  private async offer() {
    if (this.closed || this.making) return;
    this.making = true;
    try {
      await this.pc.setLocalDescription();
      if (this.pc.localDescription) this.tell("offer", { d: this.pc.localDescription.toJSON() });
    } catch {
      // The connection changed underneath it. The browser asks again when one is still needed.
    } finally {
      this.making = false;
    }
  }

  /** One at a time and in order, however quickly they arrive. */
  receive(s: Incoming) {
    this.work = this.work.then(() => this.take(s)).catch(() => {});
  }

  private async take(s: Incoming) {
    if (this.closed) return;
    const body = JSON.parse(s.body) as Body;
    // Delivered twice, because an answer from our server was lost on the way.
    if (!(body.n > this.last)) return;
    this.last = body.n;
    const { pc } = this;
    if (s.kind === "ice" && body.c) {
      if (!pc.remoteDescription) return void (this.early.length < 200 && this.early.push(body.c));
      return pc.addIceCandidate(body.c).catch(() => {});
    }
    if (!body.d || (s.kind !== "offer" && s.kind !== "answer") || body.d.type !== s.kind) return;
    if (s.kind === "answer" && pc.signalingState !== "have-local-offer") return;
    if (s.kind === "offer") {
      const clash = this.making || pc.signalingState !== "stable";
      this.ignoring = this.lead && clash;
      if (this.ignoring) return;
    }
    await pc.setRemoteDescription(body.d);
    if (s.kind === "offer" && !this.agreed && !this.lead) {
      const places = pc.getTransceivers().slice(0, PLACES.length);
      places.forEach((t) => (t.direction = "sendrecv"));
      this.senders = places.map((t) => t.sender);
      this.receivers = places.map((t) => t.receiver);
    }
    const first = !this.agreed;
    this.agreed = true;
    for (const c of this.early.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (s.kind === "offer") {
      await pc.setLocalDescription();
      if (pc.localDescription) this.tell("answer", { d: pc.localDescription.toJSON() });
      if (first && !this.lead && !this.closed) this.on.ready();
    }
  }

  sender(p: Place): RTCRtpSender | undefined {
    return this.senders[PLACES.indexOf(p)];
  }
  receiver(p: Place): RTCRtpReceiver | undefined {
    return this.receivers[PLACES.indexOf(p)];
  }
  get connected() {
    return this.pc.connectionState === "connected";
  }

  /** Look for a new route, keeping the call going on the old one for as long as that works. */
  restart(ice?: IceServer[]) {
    if (this.closed) return;
    if (ice) this.pc.setConfiguration({ ...this.pc.getConfiguration(), iceServers: ice });
    this.pc.restartIce();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    const { pc } = this;
    pc.onicecandidate = pc.onconnectionstatechange = pc.onnegotiationneeded = null;
    for (const ch of [this.messages, this.files]) {
      ch.onopen = ch.onmessage = null;
      ch.close();
    }
    pc.close();
  }
}
