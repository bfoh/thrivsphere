import { VideoTrack } from "@livekit/react-native";
import { useKeepAwake } from "expo-keep-awake";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { openBrowserAsync } from "expo-web-browser";
import * as React from "react";
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRoom, type Seen, type Stopped } from "@/call/room";
import type { Open, Pass, Snapshot } from "@/call/types";
import { ApiError, useApi } from "@/lib/api";
import { SITE } from "@/lib/config";
import { colour } from "@/lib/theme";
import { Icon, type IconName } from "@/ui/Icon";
import { Button, Card, HelpButton, Live, Next, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";
import { useKeepsOpen, useUnlocked } from "@/ui/Lock";

const POLL_MS = 4000;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
const leaveScreen = () => (router.canGoBack() ? router.back() : router.replace("/"));

const STOPPED: Record<Stopped, string> = {
  elsewhere: "You joined this session on another device, so it stopped here.",
  removed: "Your practitioner has ended your place in this session.",
  lost: "The connection was lost. You can join again.",
  scrambled: "This call's encryption didn't work, so we stopped it. Please join again.",
};

/** One meeting, from the wait before it to the end. The server decides each step; this shows it. */
export default function Call() {
  // While waiting too: a phone that goes to sleep stops asking, and they drop off the practitioner's list.
  useKeepAwake();
  const { id } = useLocalSearchParams<{ id: string }>();
  const unlocked = useUnlocked();
  const api = useApi();
  const [snap, setSnap] = React.useState<Snapshot | null>(null);
  const [lost, setLost] = React.useState<ApiError | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  /** Asked to come in, with or without a camera. Not the same as being let in. */
  const [asked, setAsked] = React.useState<{ camera: boolean } | null>(null);
  const [pass, setPass] = React.useState<Extract<Pass, { engine: "livekit" }> | null>(null);
  const path = `/api/meet/${encodeURIComponent(id)}`;

  const look = React.useCallback(async () => {
    try {
      setSnap(await api.get<Snapshot>(path));
      setLost(null);
    } catch (err) {
      setLost(err as ApiError);
    }
  }, [api, path]);

  // This asking is also how the server knows someone is still waiting.
  React.useEffect(() => {
    let here = true;
    let t: ReturnType<typeof setTimeout>;
    const go = async () => {
      await look();
      if (here) t = setTimeout(go, POLL_MS);
    };
    void go();
    return () => {
      here = false;
      clearTimeout(t);
    };
  }, [look]);

  const ok = snap?.access === "ok" ? snap : null;
  const admitted = !!ok && ok.phase === "open" && ok.admission === "admitted";

  // Let in: fetch the pass, which is good for a minute and only for this person.
  // Never behind the lock, where a microphone and camera would come on unseen.
  React.useEffect(() => {
    if (!asked || !admitted || pass || !unlocked) return;
    let here = true;
    api.post<Pass>(`${path}/pass`, {}).then(
      (p) => {
        if (!here) return;
        if (p.engine === "livekit") return setPass(p);
        setAsked(null);
        setError("This session is using a kind of call the app can't join yet. Please open it on thrivsphere.org.");
      },
      (err: ApiError) => {
        if (!here) return;
        setAsked(null);
        setError(err.message);
      }
    );
    return () => void (here = false);
  }, [api, path, asked, admitted, pass, unlocked]);

  const ask = async (camera: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setSnap(await api.post<Snapshot>(`${path}/enter`, {}));
      setAsked({ camera });
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const stop = React.useCallback((why: Stopped) => {
    setPass(null);
    setAsked(null);
    setError(STOPPED[why]);
  }, []);
  const leave = () => {
    void api.post(`${path}/leave`, {}).catch(() => {});
    setPass(null);
    setAsked(null);
    leaveScreen();
  };
  const host = async (body: object) => {
    try {
      setSnap(await api.post<Snapshot>(`${path}/host`, body));
      setError(null);
      return true;
    } catch (err) {
      setError((err as ApiError).message);
      return false;
    }
  };

  if (pass && asked && ok && admitted) return <InCall key={pass.token} pass={pass} camera={asked.camera} snap={ok} trouble={error} onStopped={stop} onLeave={leave} onHost={host} />;

  return (
    <Page back={!asked}>
      {!snap ? (
        <Waiting error={lost} again={() => void look()} />
      ) : !ok ? (
        <>
          <Words kind="title">We can't find that session</Words>
          <Words>It may have been moved or cancelled. Your sessions are on your home screen.</Words>
          <Button label="Back" tone="plain" onPress={leaveScreen} />
        </>
      ) : (
        <>
          <Before snap={ok} asked={!!asked} busy={busy} onAsk={(c) => void ask(c)} onLeave={leave} />
          {error && <Notice>{error}</Notice>}
          {lost && <Notice>{lost.message}</Notice>}
        </>
      )}
    </Page>
  );
}

function Before({ snap, asked, busy, onAsk, onLeave }: { snap: Open; asked: boolean; busy: boolean; onAsk: (camera: boolean) => void; onLeave: () => void }) {
  const isHost = snap.role === "host" || snap.role === "cohost";
  const who = snap.withName?.trim() || (isHost ? "your client" : "your practitioner");
  const title = <Words kind="title">{snap.kind === "team" ? "Team call" : `Your session with ${who}`}</Words>;
  const when = <Words>{time(snap.startsAt)} to {time(snap.endsAt)}, UK time</Words>;

  if (snap.phase === "ended" || snap.phase === "over") return <>{title}<Words>This session has ended.</Words><Button label="Done" onPress={onLeave} /></>;
  if (snap.phase === "cancelled") return <>{title}<Words>This session isn't going ahead at this time. Your home screen shows what's booked.</Words><Button label="Back" tone="plain" onPress={onLeave} /></>;
  if (!snap.available)
    return (
      <>
        {title}
        <Words>Video sessions aren't available here just now.</Words>
        {snap.backup ? <Button label="Open the backup room" onPress={() => void openBrowserAsync(snap.backup!)} /> : <Words>Your practitioner will contact you about how to meet.</Words>}
      </>
    );
  if (snap.phase === "early") return <>{title}{when}<Card><Words kind="heading">Opens at {time(snap.opensAt)}</Words><Words>Stay on this screen and it will open by itself.</Words></Card></>;

  // Turned away, or taken out: said plainly, and never as though still waiting.
  if (snap.admission === "removed" || (asked && snap.admission === "rejected"))
    return <>{title}<Words>You haven't been let in this time. If that seems wrong, please contact your practitioner.</Words><Button label="Ask again" tone="plain" busy={busy} onPress={() => onAsk(true)} /></>;

  if (asked)
    return (
      <>
        {title}
        <Card style={{ alignItems: "center", paddingVertical: 34, gap: 14 }}>
          <ActivityIndicator size="large" color={colour.tealDeep} />
          <View style={{ gap: 6 }}>
            <Live kind="heading" style={{ textAlign: "center" }}>{snap.admission === "admitted" ? "Taking you in" : "You're in the waiting room"}</Live>
            {snap.admission !== "admitted" && <Words style={{ textAlign: "center" }}>{who === "your practitioner" ? "Your practitioner" : who} will let you in. Nobody can see or hear you yet.</Words>}
          </View>
        </Card>
        <Button label="Stop waiting" tone="plain" onPress={onLeave} />
      </>
    );

  return (
    <>
      {title}
      {when}
      <Button label={isHost ? "Start with camera" : snap.admission === "admitted" ? "Rejoin with camera" : "Ask to join with camera"} icon="camera" tone="gold" busy={busy} onPress={() => onAsk(true)} />
      <Button label="Join without camera" icon="cameraOff" tone="plain" disabled={busy} onPress={() => onAsk(false)} />
      <Words kind="small">{isHost ? "Nobody can come in until you let them in." : "Your practitioner will let you in. Find somewhere private if you can."}</Words>
      {snap.e2ee && (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
          <Icon name="shield" color={colour.link} />
          <Words kind="small" style={{ flex: 1 }}>Sound and picture are end-to-end encrypted. Sessions are not recorded.</Words>
        </View>
      )}
      <TextButton label="Open on thrivsphere.org instead" onPress={() => void openBrowserAsync(`${SITE}/join`)} />
    </>
  );
}

/** `over` is for the small picture: without it Android draws the large one on top. */
function Picture({ seen, mirror, over, fit = "cover" }: { seen: Seen; mirror?: boolean; over?: boolean; fit?: "cover" | "contain" }) {
  return <VideoTrack trackRef={{ participant: seen.participant, publication: seen.publication, source: seen.publication.source }} mirror={mirror} zOrder={over ? 1 : 0} objectFit={fit} style={{ flex: 1 }} />;
}

function InCall({ pass, camera, snap, trouble, onStopped, onLeave, onHost }: {
  pass: Extract<Pass, { engine: "livekit" }>;
  camera: boolean;
  snap: Open;
  trouble: string | null;
  onStopped: (why: Stopped) => void;
  onLeave: () => void;
  onHost: (body: object) => Promise<boolean>;
}) {
  useKeepsOpen(true);
  const inFront = useIsFocused();
  const inset = useSafeAreaInsets();
  const { view, problems, turn, flip } = useRoom(pass, React.useMemo(() => ({ camera }), [camera]), onStopped);
  const [ending, setEnding] = React.useState(false);
  const [closing, setClosing] = React.useState(false);

  // The back button asks first. One stray press must not end a session.
  React.useEffect(() => {
    // Urgent help may be open over the call, and Back is for that first.
    if (!inFront) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setEnding((e) => !e);
      return true;
    });
    return () => sub.remove();
  }, [inFront]);

  const end = async () => {
    setClosing(true);
    // If it didn't end, stay: leaving now would leave the others in it.
    if (await onHost({ do: "end" })) onLeave();
    else setClosing(false);
  };

  const names = new Map(snap.people?.map((p) => [p.id, p.name]));
  const shared = view.others.find((o) => o.screen);
  const isHost = snap.role === "host";
  const waiting = snap.host?.waiting ?? [];
  const status = view.state === "joining" ? "Joining…" : view.state === "back" ? "Reconnecting…" : view.others.length === 0 ? "Nobody else is here yet" : null;

  return (
    <View style={{ flex: 1, backgroundColor: colour.night }}>
      <StatusBar style="light" />
      <View style={StyleSheet.absoluteFill}>
        {shared?.screen ? (
          <View style={{ flex: 1 }} accessible accessibilityLabel={`${names.get(shared.id) ?? "Someone"} is sharing their screen`}><Picture seen={shared.screen} fit="contain" /></View>
        ) : (
          view.others.map((o) => (
            <View key={o.id} style={{ flex: 1, alignItems: "stretch", justifyContent: "center" }} accessible accessibilityLabel={`${names.get(o.id) ?? "Someone"}, camera ${o.camera ? "on" : "off"}, microphone ${o.mic ? "on" : "off"}`}>
              {o.camera ? <Picture seen={o.camera} /> : <View style={{ alignItems: "center", gap: 10 }}><Icon name="cameraOff" size={34} color="#9db0c9" /><Words style={{ color: colour.white }}>{names.get(o.id) ?? "Their camera"} {names.has(o.id) ? "has their camera off" : "is off"}</Words></View>}
            </View>
          ))
        )}
      </View>

      <View style={{ paddingTop: inset.top + 8, paddingLeft: inset.left + 16, paddingRight: inset.right + 16, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        {pass.e2eeKey ? <View style={call.chip}><Icon name="lock" size={15} color={colour.white} /><Words kind="small" style={{ color: colour.white }}>Encrypted</Words></View> : <View />}
        <View style={call.chip}><HelpButton light /></View>
      </View>

      <View style={{ flexGrow: 1, flexShrink: 0, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 8, gap: 8 }} pointerEvents="none">
        {status && <View style={call.chip}><Live kind="heading" style={{ color: colour.white, textAlign: "center" }}>{status}</Live></View>}
        {shared && view.others.map((o) => (
          <View key={o.id} style={call.chip}>
            {!o.mic && <Icon name="micOff" size={15} color={colour.white} />}
            <Words kind="small" style={{ color: colour.white }}>{names.get(o.id) ?? "Someone"}{o.mic ? "" : ", microphone off"}</Words>
          </View>
        ))}
      </View>

      {/* Gives way before the buttons do, on a small phone or with large text. */}
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingLeft: inset.left + 16, paddingRight: inset.right + 16, gap: 10, width: "100%", maxWidth: 640, alignSelf: "center" }}>
        {view.mine && !ending && waiting.length === 0 && (
          <View style={call.me} accessible accessibilityLabel="Your own picture">
            <Picture seen={view.mine} mirror over />
          </View>
        )}
        {trouble && <Notice>{trouble}</Notice>}
        {problems.map((p) => <Notice key={p}>{p}</Notice>)}
        {waiting.map((w) => (
          <Card key={w.id}>
            <Live kind="heading">{w.name} is waiting</Live>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button label="Let in" name={`Let in ${w.name}`} tone="gold" onPress={() => void onHost({ do: "admit", id: w.id })} style={{ flex: 1 }} />
              <Button label="Not now" name={`Not now, ${w.name}`} tone="plain" onPress={() => void onHost({ do: "reject", id: w.id })} style={{ flex: 1 }} />
            </View>
          </Card>
        ))}
        {ending && (
          <Card>
            <Next kind="heading">Leave the session?</Next>
            <Button label="Leave" tone={isHost ? "navy" : "danger"} disabled={closing} onPress={onLeave} />
            {isHost && <Button label="End it for everyone" tone="danger" busy={closing} onPress={end} />}
            <Button label="Stay" tone="plain" disabled={closing} onPress={() => setEnding(false)} />
          </Card>
        )}
      </ScrollView>

      <View style={[call.bar, { paddingBottom: inset.bottom + 16 }]}>
        <Round icon={view.mic ? "mic" : "micOff"} label={view.mic ? "Turn microphone off" : "Turn microphone on"} off={!view.mic} onPress={() => turn("mic", !view.mic)} />
        <Round icon={view.camera ? "camera" : "cameraOff"} label={view.camera ? "Turn camera off" : "Turn camera on"} off={!view.camera} onPress={() => turn("camera", !view.camera)} />
        <Round icon="flip" label="Use the other camera" disabled={!view.camera} onPress={flip} />
        <Round icon="hangUp" label="Leave" danger onPress={() => setEnding(true)} />
      </View>
    </View>
  );
}

function Round({ icon, label, off, danger, disabled, onPress }: { icon: IconName; label: string; off?: boolean; danger?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [call.round, { backgroundColor: danger ? colour.danger : off ? colour.white : "rgba(15,29,48,0.72)", opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} size={26} color={off ? colour.navy : colour.white} />
    </Pressable>
  );
}

const call = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, minHeight: 36, borderRadius: 18, backgroundColor: "rgba(15,29,48,0.6)" },
  me: { alignSelf: "flex-end", width: 108, height: 150, borderRadius: 16, overflow: "hidden", backgroundColor: "#000", borderWidth: 1, borderColor: "rgba(255,255,255,0.35)" },
  bar: { flexDirection: "row", justifyContent: "center", gap: 18, paddingTop: 14 },
  round: { width: 60, height: 60, borderRadius: 30, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", alignItems: "center", justifyContent: "center" },
});
