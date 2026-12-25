import * as React from "react";
import { View } from "react-native";
import { forgetFiles } from "@/lib/files";
import { useLoad } from "@/lib/load";
import { useApi } from "@/lib/api";
import { leavePhone } from "@/lib/notices";
import { useSend } from "@/lib/send";
import { useSession } from "@/lib/session";
import { Check } from "@/ui/forms";
import { Button, Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Closing = { title: string; agree: string; warnings: string[]; facts: { heading: string; text: string }[] };
const PATH = "/api/mobile/v1/account";

/** Deleting an account. The website says what it means for this person, and does it. */
export default function Close() {
  const { signOut } = useSession();
  const api = useApi();
  const { data, error, refresh } = useLoad<Closing>(PATH);
  const { send, busy, message } = useSend();
  const [on, setOn] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);

  const go = async () => {
    const r = await send(PATH, { agree: on });
    if (r.status !== "ok") return;
    forgetFiles();
    void leavePhone(api);
    setDone(r.message ?? "Your account is closed.");
  };

  if (done)
    return (
      <Page>
        <Words kind="title" accessibilityLiveRegion="polite">Your account is closed</Words>
        <Words>{done}</Words>
        <Button label="Finish" onPress={() => void signOut()} />
      </Page>
    );
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  return (
    <Page back>
      <Words kind="title">{data.title}</Words>
      {data.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      <Card style={{ gap: 16 }}>
        {data.facts.map((f) => (
          <View key={f.heading} style={{ gap: 4 }}>
            <Words kind="heading">{f.heading}</Words>
            <Words>{f.text}</Words>
          </View>
        ))}
      </Card>
      <Check label={data.agree} on={on} set={setOn} />
      {message && <Notice>{message}</Notice>}
      <Button label={data.title} tone="danger" busy={busy} disabled={!on} onPress={() => void go()} />
    </Page>
  );
}
