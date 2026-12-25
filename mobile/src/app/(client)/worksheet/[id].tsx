import { useLocalSearchParams, useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import * as React from "react";
import { Alert, View } from "react-native";
import { useLoad } from "@/lib/load";
import { useSend, type Answer } from "@/lib/send";
import { colour } from "@/lib/theme";
import type { Raw, Template } from "@/lib/worksheet";
import { HelpNow } from "@/ui/HelpLines";
import { Button, Card, Notice, Page, Waiting, Words } from "@/ui/kit";
import { Sheet } from "@/ui/Sheet";

type Data = { template: Template; answers: Raw; revision: number; note: string | null; open: boolean; sent: string | null };

export default function Worksheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, refresh } = useLoad<Data>(`/api/mobile/v1/worksheets/${id}`);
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
        <Fill path={`/api/mobile/v1/worksheets/${id}`} start={data} sent={() => void refresh()} />
      ) : (
        <>
          {data.sent && <Notice tone="calm">{data.sent}</Notice>}
          <Sheet template={data.template} raw={data.answers} />
        </>
      )}
      <HelpNow />
    </Page>
  );
}

/** Keeps its own copy of the answers: reading the page again must never write over what is being typed. */
function Fill({ path, start, sent }: { path: string; start: Data; sent: () => void }) {
  const [raw, setRaw] = React.useState(start.answers);
  const [saved, setSaved] = React.useState(start.answers);
  const revision = React.useRef(start.revision);
  const { send, busy, message, errors, answer } = useSend<Answer & { revision?: number }>();
  const [doing, setDoing] = React.useState<"save" | "submit">("save");
  const dirty = raw !== saved;
  const navigation = useNavigation();

  usePreventRemove(dirty, ({ data }) => {
    Alert.alert("Leave without saving?", "What you've written since you last saved will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  const set = React.useCallback((name: string, values: string[]) => setRaw((r) => ({ ...r, [name]: values })), []);
  const go = async (intent: "save" | "submit") => {
    const sending = raw;
    setDoing(intent);
    const r = await send(path, { intent, revision: String(revision.current), answers: sending });
    if (r.revision) revision.current = r.revision;
    if (r.status !== "ok") return;
    setSaved(sending);
    if (intent === "submit") sent();
  };
  const confirm = () =>
    Alert.alert("Send to your practitioner?", "Once sent, you won't be able to change your answers.", [
      { text: "Not yet", style: "cancel" },
      { text: "Send", onPress: () => void go("submit") },
    ]);

  return (
    <>
      <Sheet template={start.template} raw={raw} set={set} errors={errors} />
      {message && <Notice>{message}</Notice>}
      {!dirty && answer?.status === "ok" && <Notice tone="calm">{answer.message}</Notice>}
      <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colour.line, paddingTop: 16 }}>
        <Button label="Save my progress" tone="plain" busy={busy && doing === "save"} disabled={busy} onPress={() => void go("save")} />
        <Button label="Send to my practitioner" tone="gold" busy={busy && doing === "submit"} disabled={busy} onPress={confirm} />
        <Words kind="small">Your answers are saved in your account only when you press Save or Send. Nothing is kept on this phone.</Words>
      </View>
    </>
  );
}
