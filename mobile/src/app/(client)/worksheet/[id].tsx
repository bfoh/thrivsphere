import { useLocalSearchParams, useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import * as React from "react";
import { Alert, AppState, View } from "react-native";
import { ApiError, useApi } from "@/lib/api";
import { useLoad } from "@/lib/load";
import { useSend, type Answer } from "@/lib/send";
import { colour } from "@/lib/theme";
import { holds, type Raw, type Template } from "@/lib/worksheet";
import { HelpNow } from "@/ui/HelpLines";
import { Button, Card, Live, Notice, Page, Waiting, Words } from "@/ui/kit";
import { Sheet } from "@/ui/Sheet";

type Data = { template: Template; answers: Raw; revision: number; note: string | null; open: boolean; sent: string | null };
type Kept = Answer & { revision?: number };

export default function Worksheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, refresh } = useLoad<Data>(`/api/mobile/v1/worksheets/${id}`);
  const again = React.useCallback(() => void refresh(), [refresh]);
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  return (
    // Sent, it is a new page to read from the top.
    <Page back key={data.open ? "open" : "sent"}>
      <Words kind="title">{data.template.title}</Words>
      {data.note && (
        <Card>
          <Words kind="label">From your practitioner</Words>
          <Words>{data.note}</Words>
        </Card>
      )}
      {data.open ? (
        <Fill path={`/api/mobile/v1/worksheets/${id}`} start={data} sent={again} />
      ) : (
        <>
          {data.sent && <Notice still tone="calm">{data.sent}</Notice>}
          <Sheet template={data.template} raw={data.answers} />
        </>
      )}
      <HelpNow />
    </Page>
  );
}

/** How long a pause in typing is before what they have written is saved. */
const PAUSE_MS = 15_000;

/**
 * Keeps its own copy of the answers: reading the page again must never write over what is being typed.
 *
 * Saves by itself after a pause and on leaving the app, as the worksheets say.
 * What it can't save by itself it leaves for the button, which says why.
 */
function Fill({ path, start, sent }: { path: string; start: Data; sent: () => void }) {
  const api = useApi();
  const [raw, setRaw] = React.useState(start.answers);
  const [saved, setSaved] = React.useState(start.answers);
  const [said, setSaid] = React.useState<string | null>(null);
  const now = React.useRef({ raw, saved, revision: start.revision, sent: false });
  /** Sent, but the answer was lost on the way back: it may have been saved. */
  const unsure = React.useRef<Raw | null>(null);
  const line = React.useRef<Promise<unknown>>(Promise.resolve());
  const { send, message, errors } = useSend<Kept>();
  const [doing, setDoing] = React.useState<"save" | "submit" | null>(null);
  const dirty = raw !== saved;
  const navigation = useNavigation();

  usePreventRemove(dirty, ({ data }) => {
    Alert.alert("Leave without saving?", "What you've written since it was last saved will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  const set = React.useCallback((name: string, values: string[]) => {
    now.current.raw = { ...now.current.raw, [name]: values };
    setRaw(now.current.raw);
  }, []);
  const keep = React.useCallback((answers: Raw, revision: number) => {
    now.current.saved = answers;
    now.current.revision = revision;
    setSaved(answers);
  }, []);

  /** Finds out what became of a save whose answer was lost, or the next one would be refused as an old copy. */
  const settle = React.useCallback(async () => {
    const was = unsure.current;
    if (!was) return;
    const there = await api.get<Data>(path);
    unsure.current = null;
    if (!there.open) {
      now.current.sent = true;
      sent();
    } else if (there.revision === now.current.revision + 1 && holds(there.answers, was)) keep(was, there.revision);
  }, [api, path, sent, keep]);

  const quietly = React.useCallback(() => {
    line.current = line.current.then(async () => {
      if (now.current.sent || now.current.raw === now.current.saved) return;
      let sending: Raw | null = null;
      try {
        await settle();
        if (now.current.sent) return;
        sending = now.current.raw;
        const r = await api.post<Kept>(path, { intent: "save", revision: String(now.current.revision), answers: sending }, 30_000);
        if (r.status !== "ok" || !r.revision) return;
        keep(sending, r.revision);
        setSaid(r.message ?? null);
      } catch (err) {
        if (sending && err instanceof ApiError && err.code === "unreached") unsure.current = sending;
      }
    });
  }, [api, path, settle, keep]);

  React.useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(quietly, PAUSE_MS);
    return () => clearTimeout(t);
  }, [raw, dirty, quietly]);
  React.useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => void (s === "background" && quietly()));
    return () => sub.remove();
  }, [quietly]);

  const go = (intent: "save" | "submit") => {
    if (doing) return;
    setDoing(intent);
    line.current = line.current.then(async () => {
      await settle().catch(() => {});
      if (!now.current.sent) {
        const sending = now.current.raw;
        const r = await send(path, { intent, revision: String(now.current.revision), answers: sending });
        if (r.lost) unsure.current = sending;
        if (r.status === "ok") {
          keep(sending, r.revision ?? now.current.revision);
          setSaid(r.message ?? null);
          if (intent === "submit") {
            now.current.sent = true;
            sent();
          }
        }
      }
      setDoing(null);
    });
  };
  const confirm = () =>
    Alert.alert("Send to your practitioner?", "Once sent, you won't be able to change your answers.", [
      { text: "Not yet", style: "cancel" },
      { text: "Send", onPress: () => go("submit") },
    ]);

  return (
    <>
      <Sheet template={start.template} raw={raw} set={set} errors={errors} />
      {message && <Notice>{message}</Notice>}
      {said && !message && <Live kind="small">{said}</Live>}
      <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colour.line, paddingTop: 16 }}>
        <Button label="Save my progress" tone="plain" busy={doing === "save"} disabled={!!doing} onPress={() => go("save")} />
        <Button label="Send to my practitioner" tone="gold" busy={doing === "submit"} disabled={!!doing} onPress={confirm} />
        <Words kind="small">Your answers are saved in your account as you go. Nothing is kept on this phone.</Words>
      </View>
    </>
  );
}
