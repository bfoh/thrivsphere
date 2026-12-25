import { router } from "expo-router";
import * as React from "react";
import { View } from "react-native";
import { useOpenFile } from "@/lib/files";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { colour } from "@/lib/theme";
import { Join, type Place } from "@/ui/Join";
import { Button, Card, Next, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Upcoming = { id: string; when: string; what: string; withWhom: string | null; place: Place; movable: boolean; started: boolean; change: string | null; cancelling: string | null };
type Data = {
  upcoming: Upcoming[];
  past: { id: string; when: string; what: string; rateable: boolean; rating: { stars: number; note: string | null } | null }[];
  remaining: string;
  packages: { id: string; words: string }[];
};

export default function Appointments() {
  const { data, error, refresh, refreshing } = useLoad<Data>("/api/mobile/v1/appointments");
  const [done, setDone] = React.useState<string | null>(null);
  const files = useOpenFile();
  const reload = { on: refreshing, go: () => void refresh() };
  if (!data) return <Page tabs refresh={reload}><Waiting error={error} again={() => void refresh()} /></Page>;

  return (
    <Page tabs refresh={reload}>
      <View>
        <Words kind="title">Your appointments</Words>
        <Words kind="small">Times are UK time.</Words>
      </View>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}
      {done && <Notice tone="calm">{done}</Notice>}
      {files.error && <Notice>{files.error}</Notice>}

      {data.upcoming.map((a) => (
        <Card key={a.id}>
          <View>
            <Words kind="heading">{a.when}</Words>
            <Words>{a.what}{a.withWhom ? `, with ${a.withWhom}` : ""}</Words>
          </View>
          <Join place={a.place} which={a.when} />
          {a.change && <Words kind="small">{a.change}</Words>}
          {!a.started && (
            <Cancel
              appointment={a}
              cancelled={(message) => {
                setDone(message);
                void refresh();
              }}
            >
              {a.movable && <TextButton label="Move" name={`Move, ${a.when}`} onPress={() => router.push({ pathname: "/move/[id]", params: { id: a.id } })} />}
              <TextButton label="Add to calendar" name={`Add to calendar, ${a.when}`} disabled={!!files.opening} onPress={() => void files.open(`/api/portal/appointments/${a.id}/calendar`, "appointment.ics", "text/calendar")} />
            </Cancel>
          )}
        </Card>
      ))}
      {data.upcoming.length === 0 && <Card><Words>You have no sessions booked.</Words></Card>}

      <Button label="Book a session" tone="gold" onPress={() => router.push("/book")} />

      <Card>
        <Words kind="heading">Your sessions</Words>
        <Words>{data.remaining}</Words>
        {data.packages.map((p) => <Words key={p.id} kind="small">{p.words}</Words>)}
        <TextButton label="Buy sessions" onPress={() => router.push("/buy")} />
      </Card>

      {data.past.length > 0 && (
        <Card style={{ gap: 16 }}>
          <Words kind="heading">Past and cancelled</Words>
          {data.past.map((p) => (
            <View key={p.id}>
              <Words kind="label">{p.when}</Words>
              <Words kind="small">{p.what}</Words>
              {(p.rating || p.rateable) && (
                <TextButton
                  name={p.rating ? undefined : `Rate this session, ${p.when}`}
                  label={p.rating ? `Your rating: ${p.rating.stars} out of 5${p.rating.note ? `, ${p.rating.note}` : ""}` : "Rate this session"}
                  onPress={() => router.push({ pathname: "/rate/[id]", params: { id: p.id } })}
                />
              )}
            </View>
          ))}
        </Card>
      )}
    </Page>
  );
}

/** Two steps, so what it will cost is read before anything happens. */
function Cancel({ appointment, cancelled, children }: { appointment: Upcoming; cancelled: (message: string) => void; children: React.ReactNode }) {
  const [asking, setAsking] = React.useState(false);
  const { send, busy, message } = useSend();
  const go = async () => {
    const r = await send(`/api/mobile/v1/appointments/${appointment.id}/cancel`, {});
    if (r.status === "ok") cancelled(r.message ?? "Cancelled.");
  };
  if (!asking)
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 22 }}>
        {children}
        <TextButton label="Cancel" name={`Cancel, ${appointment.when}`} onPress={() => setAsking(true)} />
      </View>
    );
  return (
    <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colour.line, paddingTop: 12 }}>
      <Next>{appointment.cancelling ?? "Cancel this session?"}</Next>
      {message && <Notice>{message}</Notice>}
      <Button label="Yes, cancel it" tone="danger" busy={busy} onPress={() => void go()} />
      <Button label="Keep it" tone="plain" disabled={busy} onPress={() => setAsking(false)} />
    </View>
  );
}
