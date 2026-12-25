import { router } from "expo-router";
import { useLoad } from "@/lib/load";
import { Row } from "@/ui/forms";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Inbox = { conversations: { clientId: string; name: string; waiting: boolean; last: string }[] };

export default function StaffInbox() {
  const { data, error, refresh, refreshing } = useLoad<Inbox>("/api/mobile/v1/staff/messages");
  return (
    <Page tabs refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Messages</Words>
      <Words kind="small">To write to someone new, open them under Clients.</Words>
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice still>{error.message} This may be out of date.</Notice>}
      {data?.conversations.length === 0 && <Card><Words>No conversations yet.</Words></Card>}
      {data && data.conversations.length > 0 && (
        <Card style={{ paddingVertical: 8, gap: 4 }}>
          {data.conversations.map((c) => (
            <Row key={c.clientId} label={c.name} note={`Last message ${c.last}`} tag={c.waiting && "Waiting for an answer"} press={() => router.push({ pathname: "/talk/[id]", params: { id: c.clientId } })} />
          ))}
        </Card>
      )}
    </Page>
  );
}
