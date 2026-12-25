import { AndroidAudioTypePresets, AudioSession, RNKeyProvider } from "@livekit/react-native";
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoPresets, type Participant, type TrackPublication } from "livekit-client";
import * as React from "react";
import { AppState, Platform } from "react-native";
import { showNotice } from "./notice";
import { SealedManager } from "./sealed";
import type { Pass } from "./types";
import { DEVICE } from "@/lib/device";
import { arrived, unopened, type Arrived } from "./unopened";

/**
 * The phone's end of a ThrivMeet call. The website's is
 * src/components/meet/engine-livekit.ts, and the two must agree: the same key,
 * the same encryption for sound, picture and messages, and the same rule that
 * nobody joins an encrypted call without it.
 */
export type Seen = { publication: TrackPublication; participant: Participant };
export type InCall = {
  state: "joining" | "in" | "lost" | "back";
  mic: boolean;
  camera: boolean;
  mine: Seen | null;
  others: { id: string; camera: Seen | null; screen: Seen | null; mic: boolean }[];
};

const NOBODY: InCall = { state: "joining", mic: false, camera: false, mine: null, others: [] };

/** The phone has one sound session for every call. Whichever began last is the one using it. */
let latest: Room | null = null;

/** Seconds between looks at whether what arrives can be opened. */
const EVERY = 6;

/** Why a call stopped without this person asking. */
export type Stopped = "elsewhere" | "removed" | "lost" | "scrambled";

export function useRoom(pass: Extract<Pass, { engine: "livekit" }>, start: { camera: boolean }, onStopped: (why: Stopped) => void) {
  const [view, setView] = React.useState<InCall>(NOBODY);
  /** Kept apart, so that trouble with a camera never hides that nobody can hear them. */
  const [problem, setProblem] = React.useState<{ mic?: string; camera?: string }>({});
  const live = React.useRef<Room | null>(null);
  const stopped = React.useRef(onStopped);
  React.useEffect(() => void (stopped.current = onStopped), [onStopped]);

  React.useEffect(() => {
    let here = true;
    const keys = pass.e2eeKey ? new RNKeyProvider({}) : null;
    const room = new Room({
      adaptiveStream: { pixelDensity: "screen" },
      dynacast: true,
      // One line for sending and one for receiving. Sharing one, as it would by itself, stops the
      // other person's picture for good on Android the moment this person's camera comes on.
      singlePeerConnection: false,
      videoCaptureDefaults: { resolution: VideoPresets.h540.resolution, facingMode: "user" },
      publishDefaults: { simulcast: true, videoCodec: "vp8", videoEncoding: VideoPresets.h540.encoding, dtx: true },
      ...(keys ? { encryption: { e2eeManager: new SealedManager(keys) } } : {}),
    });
    live.current = room;
    latest = room;

    /** On an encrypted call, a picture that arrives without encryption isn't shown. */
    const seen = (p: Participant, source: Track.Source): Seen | null => {
      const publication = p.getTrackPublication(source);
      return publication?.track && !publication.isMuted && (!keys || publication.isEncrypted) ? { publication, participant: p } : null;
    };
    const look = () => {
      if (!here) return;
      const me = room.localParticipant;
      setView({
        state: room.state === ConnectionState.Connected ? "in" : room.state === ConnectionState.Connecting ? "joining" : "back",
        mic: me.isMicrophoneEnabled,
        camera: me.isCameraEnabled,
        mine: seen(me, Track.Source.Camera),
        others: [...room.remoteParticipants.values()].map((p) => ({ id: p.identity, camera: seen(p, Track.Source.Camera), screen: seen(p, Track.Source.ScreenShare), mic: p.isMicrophoneEnabled })),
      });
    };
    for (const e of [
      RoomEvent.ConnectionStateChanged, RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed,
      RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ParticipantEncryptionStatusChanged,
    ] as const) room.on(e, look);
    // Sound can't be hidden like a picture, so what arrives unencrypted is not taken at all.
    room.on(RoomEvent.TrackSubscribed, (_, pub) => {
      if (keys && !pub.isEncrypted) pub.setSubscribed(false);
    });
    room.on(RoomEvent.EncryptionError, () => here && stopped.current("scrambled"));
    room.on(RoomEvent.Disconnected, (why) => {
      if (!here || why === DisconnectReason.CLIENT_INITIATED) return;
      stopped.current(why === DisconnectReason.DUPLICATE_IDENTITY ? "elsewhere" : why === DisconnectReason.PARTICIPANT_REMOVED ? "removed" : "lost");
    });

    const counted = new Map<string, Arrived>();
    const watch = setInterval(async () => {
      if (!keys) return;
      const tracks = [...room.remoteParticipants.values()].flatMap((p) => [...p.trackPublications.values()]).filter((t) => t.track && !t.isMuted);
      for (const id of counted.keys()) if (!tracks.some((t) => t.trackSid === id)) counted.delete(id);
      for (const t of tracks) {
        const report = await t.track?.getRTCStatsReport().catch(() => undefined);
        const now = report && arrived(report.values());
        if (!here || !now) continue;
        const before = counted.get(t.trackSid);
        counted.set(t.trackSid, now);
        if (before && unopened(before, now, EVERY)) return stopped.current("scrambled");
      }
    }, EVERY * 1000);

    let hideNotice: (() => void) | null = null;
    // Not when joining, since someone may only allow the microphone later.
    room.on(RoomEvent.LocalTrackPublished, (pub) => {
      if (here && pub.source === Track.Source.Microphone) hideNotice ??= showNotice();
    });
    // Out of sight Android takes the camera away and leaves the others a frozen picture. Off is
    // honest, and it comes back when they do. The sound carries on, under the notice.
    let paused = false;
    const away = AppState.addEventListener("change", (s) => {
      if (Platform.OS !== "android") return;
      const me = room.localParticipant;
      if (s === "background" && me.isCameraEnabled) {
        paused = true;
        void me.setCameraEnabled(false).catch(() => {});
      } else if (s === "active" && paused) {
        paused = false;
        void me.setCameraEnabled(true).catch(() => here && setProblem((p) => ({ ...p, camera: "Your camera didn't come back on. Try the camera button." })));
      }
    });

    const join = async () => {
      if (keys && pass.e2eeKey) {
        await keys.setSharedKey(pass.e2eeKey);
        await room.setE2EEEnabled(true);
      }
      if (!here) return;
      await AudioSession.configureAudio({ android: { preferredOutputList: ["bluetooth", "headset", "speaker"], audioTypeOptions: AndroidAudioTypePresets.communication }, ios: { defaultOutput: "speaker" } });
      await AudioSession.startAudioSession();
      if (!here) return;
      await room.connect(pass.url, pass.token, { maxRetries: 1, peerConnectionTimeout: 15_000 });
      if (!here) return void room.disconnect();
      // On a phone LiveKit only says so once connected. Nothing of ours has been sent yet.
      if (keys && !room.isE2EEEnabled) {
        await room.disconnect();
        return stopped.current("scrambled");
      }
      look();
      // Sound first, so nobody waits in silence for a camera.
      await room.localParticipant.setMicrophoneEnabled(true).catch(() => here && setProblem((p) => ({ ...p, mic: `Your microphone is off for this app. Turn it on in your ${DEVICE}'s settings so you can be heard.` })));
      if (start.camera) await room.localParticipant.setCameraEnabled(true).catch(() => here && setProblem((p) => ({ ...p, camera: `Your camera is off for this app. You can turn it on in your ${DEVICE}'s settings.` })));
      look();
    };
    const joining = join().catch(() => void (here && stopped.current("lost")));

    return () => {
      here = false;
      clearInterval(watch);
      away.remove();
      hideNotice?.();
      live.current = null;
      // In order, and only once joining has let go: the key must outlive everything that uses it.
      void joining
        .then(() => room.disconnect())
        .then(() => (latest === room ? AudioSession.stopAudioSession() : undefined))
        .catch(() => {})
        .finally(() => keys?.dispose());
    };
  }, [pass, start.camera]);

  const turn = (what: "mic" | "camera", on: boolean) => {
    const me = live.current?.localParticipant;
    setProblem((p) => ({ ...p, [what]: undefined }));
    void (what === "mic" ? me?.setMicrophoneEnabled(on) : me?.setCameraEnabled(on))?.catch(() =>
      setProblem((p) => ({ ...p, [what]: `We couldn't turn your ${what === "mic" ? "microphone" : "camera"} on. Check it is allowed in your ${DEVICE}'s settings.` }))
    );
  };
  const flip = () => {
    const track = live.current?.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    const facing = track?.mediaStreamTrack.getSettings().facingMode === "environment" ? "user" : "environment";
    void (track as { restartTrack?: (o: object) => Promise<void> } | undefined)?.restartTrack?.({ facingMode: facing }).catch(() => {});
  };
  return { view, problems: [problem.mic, problem.camera].filter((p) => p !== undefined), turn, flip };
}
