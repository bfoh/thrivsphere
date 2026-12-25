import * as React from "react";
import { Switch, View } from "react-native";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { colour } from "@/lib/theme";
import { ContactForm } from "@/ui/ContactForm";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

export default function Details() {
  return (
    <Page back>
      <Words kind="title">Your details</Words>
      <Emails />
      <ContactForm label="Save" />
    </Page>
  );
}

function Emails() {
  const { data, error, refresh } = useLoad<{ reminders: boolean }>("/api/mobile/v1/details");
  const { send, message, busy } = useSend();
  const [asked, setAsked] = React.useState<boolean | null>(null);
  if (!data) return error ? <Waiting error={error} again={() => void refresh()} /> : null;
  const on = asked ?? data.reminders;
  const change = async (next: boolean) => {
    setAsked(next);
    // Never shown as off unless it is: someone may be relying on it for their safety.
    if ((await send("/api/mobile/v1/reminders", { on: next })).status !== "ok") setAsked(!next);
  };
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Words kind="heading" style={{ flex: 1 }}>Email me about appointments and new messages</Words>
        <Switch accessibilityLabel="Email me about appointments and new messages" value={on} disabled={busy} onValueChange={(v) => void change(v)} trackColor={{ true: colour.tealDeep, false: "#c3cbd6" }} thumbColor={colour.white} />
      </View>
      {message && <Notice>{message}</Notice>}
      <Words kind="small">
        These say only that you have an appointment or a message, never joining links, and never anything about why you're here. If anyone else might read your email, turn them off; your appointments and messages will still be waiting when you sign in. Payment receipts are always sent.
      </Words>
    </Card>
  );
}
