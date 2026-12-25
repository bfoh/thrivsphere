import { router } from "expo-router";
import * as React from "react";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { Row } from "@/ui/forms";
import { Card, Field, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Client = { id: string; name: string; status: string; flagged: boolean; concerns: number };
type List = { status: string; message?: string; clients: Client[] };
const PATH = "/api/mobile/v1/staff/clients";

export default function StaffClients() {
  const { data, error, refresh, refreshing } = useLoad<List>(PATH);
  const [text, setText] = React.useState("");
  const { send, busy, answer, message, clear } = useSend<List>();
  const found = answer?.status === "ok" ? answer.clients : null;
  const shown = found ?? data?.clients;
  return (
    <Page tabs refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Clients</Words>
      <Field label="Find a client" placeholder="Name or email" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void (text.trim() ? send(PATH, { search: text }) : clear())} />
      {found && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Words kind="small" accessibilityLiveRegion="polite">{found.length} found</Words>
          <TextButton label="Show everyone" onPress={() => {
            setText("");
            clear();
          }} />
        </View>
      )}
      {message && <Notice>{message}</Notice>}
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice>{error.message} This may be out of date.</Notice>}
      {shown?.length === 0 && !busy && <Card><Words>{found ? "No clients match that search." : "No clients yet."}</Words></Card>}
      {shown && shown.length > 0 && (
        <Card style={{ paddingVertical: 8, gap: 4 }}>
          {shown.map((c) => {
            const flag = c.flagged ? "Safeguarding flag" : c.concerns > 0 ? `${c.concerns} open ${c.concerns === 1 ? "concern" : "concerns"}` : null;
            return (
              <Row key={c.id} label={c.name} note={c.status} tag={flag} look={c.flagged ? "danger" : "look"} press={() => router.push({ pathname: "/person/[id]", params: { id: c.id } })} />
            );
          })}
        </Card>
      )}
      {!found && data?.clients.length === 200 && <Words kind="small">These are the newest 200. Search to find anyone else.</Words>}
    </Page>
  );
}
