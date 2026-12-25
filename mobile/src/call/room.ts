import { AndroidAudioTypePresets, AudioSession, RNE2EEManager, RNKeyProvider } from "@livekit/react-native";
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoPresets, type Participant, type TrackPublication } from "livekit-client";
import * as React from "react";
import type { Pass } from "./types";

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

/** Why a call stopped without this person asking. */
export type Stopped = "elsewhere" | "removed" | "lost" | "scrambled";

export function useRoom(pass: Extract<Pass, { engine: "livekit" }>, start: { camera: boolean }, onStopped: (why: Stopped) => void) {
  const [view, setView] = React.useState<InCall>(NOBODY);
  const [problem, setProblem] = React.useState<string | null>(null);
  const live = React.useRef<Room | null>(null);
  const stopped = React.useRef(onStopped);
  React.useEffect(() => void (stopped.current = onStopped), [onStopped]);

  React.useEffect(() => {
    let here = true;
    const keys = pass.e2eeKey ? new RNKeyProvider({}) : null;
    const room = new Room({
      adaptiveStream: { pixelDensity: "screen" },
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h540.resolution, facingMode: "user" },
      publishDefaults: { simulcast: true, videoCodec: "vp8", videoEncoding: VideoPresets.h540.encoding, dtx: true },
      // The second part: messages are encrypted too, as they are on the website.
      ...(keys ? { encryption: { e2eeManager: new RNE2EEManager(keys, true) } } : {}),
    });
    live.current = room;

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

    const join = async () => {
      if (keys && pass.e2eeKey) {
        await keys.setSharedKey(pass.e2eeKey);
        await room.setE2EEEnabled(true);
        if (!room.isE2EEEnabled) throw new Error("not encrypted");
      }
      if (!here) return;
      await AudioSession.configureAudio({ android: { preferredOutputList: ["bluetooth", "headset", "speaker"], audioTypeOptions: AndroidAudioTypePresets.communication }, ios: { defaultOutput: "speaker" } });
      await AudioSession.startAudioSession();
      if (!here) return;
      await room.connect(pass.url, pass.token, { maxRetries: 1, peerConnectionTimeout: 15_000 });
      if (!here) return void room.disconnect();
      look();
      // Sound first, so nobody waits in silence for a camera.
      await room.localParticipant.setMicrophoneEnabled(true).catch(() => here && setProblem("Your microphone is off for this app. Turn it on in your phone's settings so you can be heard."));
      if (start.camera) await room.localParticipant.setCameraEnabled(true).catch(() => here && setProblem("Your camera is off for this app. You can turn it on in your phone's settings."));
      look();
    };
    const joining = join().catch(() => void (here && stopped.current("lost")));

    return () => {
      here = false;
      live.current = null;
      // In order, and only once joining has let go: the key must outlive everything that uses it.
      void joining
        .then(() => room.disconnect())
        .then(() => AudioSession.stopAudioSession())
        .catch(() => {})
        .finally(() => keys?.dispose());
    };
  }, [pass, start.camera]);

  const turn = (what: "mic" | "camera", on: boolean) => {
    const me = live.current?.localParticipant;
    setProblem(null);
    void (what === "mic" ? me?.setMicrophoneEnabled(on) : me?.setCameraEnabled(on))?.catch(() =>
      setProblem(what === "mic" ? "We couldn't turn your microphone on. Check it is allowed in your phone's settings." : "We couldn't turn your camera on. Check it is allowed in your phone's settings.")
    );
  };
  const flip = () => {
    const track = live.current?.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    const facing = track?.mediaStreamTrack.getSettings().facingMode === "environment" ? "user" : "environment";
    void (track as { restartTrack?: (o: object) => Promise<void> } | undefined)?.restartTrack?.({ facingMode: facing }).catch(() => {});
  };
  return { view, problem, turn, flip };
}
