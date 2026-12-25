import { RNE2EEManager, RNKeyProvider } from "@livekit/react-native";
import { RTCFrameCryptorAlgorithm, RTCFrameCryptorFactory, type RTCFrameCryptor, type RTCRtpSender } from "@livekit/react-native-webrtc";
import { EncryptionEvent, ParticipantEvent, type LocalTrackPublication, type Room } from "livekit-client";

/** Longer than the first moments of a call, when a key can still be on its way. */
const GIVE_UP_AFTER = 4_000;
const FAILING = ["encryptionFailed", "missingKey", "internalError"];

/**
 * LiveKit's own encryption for phones, switched on sooner, and heard from when
 * it fails.
 *
 * Theirs seals a microphone or camera once it has been published, by when its
 * first moments may already have left the phone readable. This seals it as soon
 * as there is something to send through, before the other end has agreed to
 * receive it, so nothing goes out first.
 *
 * What arrives and can't be opened is watched for in room.ts.
 */
export class SealedManager extends RNE2EEManager {
  private readonly early = new Map<unknown, RTCFrameCryptor>();

  constructor(private readonly keys: RNKeyProvider) {
    // The second part: messages are encrypted too, as they are on the website.
    super(keys, true);
  }

  override setup(room: Room) {
    const me = room.localParticipant;
    me.on(ParticipantEvent.LocalSenderCreated, (sender: unknown) => {
      const seal = RTCFrameCryptorFactory.createFrameCryptorForRtpSender(me.identity, sender as RTCRtpSender, RTCFrameCryptorAlgorithm.kAesGcm, this.keys.rtcKeyProvider);
      this.listen(seal);
      void seal.setEnabled(true);
      void seal.setKeyIndex(this.keys.getLatestKeyIndex(me.identity));
      this.early.set(sender, seal);
    });
    // Ahead of LiveKit's own listener, which then finds this one and doesn't put another in its place.
    me.on(ParticipantEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
      const sender = pub.track?.sender;
      const seal = this.early.get(sender);
      if (!seal) return;
      this.early.delete(sender);
      this.seals.set(pub.trackSid, seal);
    });
    super.setup(room);
  }

  private get seals() {
    return (this as unknown as { frameCryptors: Map<string, RTCFrameCryptor> }).frameCryptors;
  }

  private listen(seal: RTCFrameCryptor) {
    let failing: ReturnType<typeof setTimeout> | undefined;
    seal.addEventListener("framecryptorstatechanged", (e) => {
      // Typed as a number by the library, and sent as a word.
      const state = String(e.state);
      if (!FAILING.includes(state)) {
        clearTimeout(failing);
        failing = undefined;
      } else
        failing ??= setTimeout(() => this.emit(EncryptionEvent.EncryptionError, new Error(state)), GIVE_UP_AFTER);
    });
  }
}
