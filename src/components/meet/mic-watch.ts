import type { LocalAudioTrack } from "livekit-client";

/**
 * Two kindnesses: "you're muted" when someone talks while muted, and "we can't
 * hear anything" when a microphone is on but silent.
 *
 * It listens to a copy of the microphone on this device alone. Only how loud it
 * is gets looked at; no sound is kept, and none is sent while muted.
 */
export class MicWatch {
  private ctx: AudioContext | null = null;
  private copy: MediaStreamTrack | null = null;
  private of = "";
  private loud = 0;
  private silent = 0;
  private told = false;
  private quietUntil = 0;
  private readonly timer: ReturnType<typeof setInterval>;
  private analyser: AnalyserNode | null = null;
  private data = new Float32Array(1024);

  constructor(
    private readonly get: () => LocalAudioTrack | undefined,
    private readonly on: { talkingMuted(): void; silent(): void }
  ) {
    this.timer = setInterval(() => this.look(), 200);
  }

  private look() {
    const track = this.get();
    const raw = track?.mediaStreamTrack;
    if (!track || !raw || raw.readyState === "ended") return this.drop();
    if (raw.id !== this.of) {
      this.drop();
      try {
        this.of = raw.id;
        this.copy = raw.clone();
        this.copy.enabled = true;
        this.ctx = new AudioContext();
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 1024;
        this.ctx.createMediaStreamSource(new MediaStream([this.copy])).connect(this.analyser);
      } catch {
        return this.drop();
      }
    }
    // Asleep until the page has been pressed, or while the phone is locked: silence then means nothing.
    if (!this.analyser || this.ctx?.state !== "running" || document.hidden || this.copy?.muted) return void this.ctx?.resume().catch(() => {});
    this.analyser.getFloatTimeDomainData(this.data);
    let sum = 0;
    for (const x of this.data) sum += x * x;
    const rms = Math.sqrt(sum / this.data.length);
    const now = Date.now();
    if (track.isMuted) {
      this.silent = 0;
      // Clear speech, for most of a second, not a cough or a keyboard.
      this.loud = rms > 0.03 ? this.loud + 1 : Math.max(0, this.loud - 1);
      if (this.loud >= 5 && now > this.quietUntil) {
        this.quietUntil = now + 45_000;
        this.loud = 0;
        this.on.talkingMuted();
      }
    } else {
      this.loud = 0;
      // Even a quiet room isn't perfectly silent; a switched-off headset is.
      this.silent = rms < 0.00002 ? this.silent + 1 : 0;
      if (this.silent >= 75 && !this.told) {
        this.told = true;
        this.on.silent();
      }
    }
  }

  private drop() {
    this.copy?.stop();
    if (this.ctx?.state !== "closed") void this.ctx?.close().catch(() => {});
    this.copy = this.ctx = this.analyser = null;
    this.of = "";
    this.loud = this.silent = 0;
  }

  close() {
    clearInterval(this.timer);
    this.drop();
  }
}
