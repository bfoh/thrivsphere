import { router } from "expo-router";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { colour, font } from "@/lib/theme";
import { Row } from "@/ui/forms";
import { Join, type Place } from "@/ui/Join";
import { NoticeOffer } from "@/ui/Notices";
import { Button, Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Home = {
  now: string;
  name: string | null;
  remaining: number;
  openWorksheets: number;
  toRate: { id: string; what: string; when: string } | null;
  upcoming: { id: string; startsAt: string; endsAt: string; when: string; what: string; withWhom: string | null; place: Place }[];
};

const SOON_MS = 60 * 60_000;

export default function ClientHome() {
  const { data, error, refresh, refreshing } = useLoad<Home>("/api/mobile/v1/home");
  const reload = { on: refreshing, go: () => void refresh() };
  if (!data) return <Page tabs refresh={reload}><Waiting error={error} again={() => void refresh()} /></Page>;

  const [next, ...later] = data.upcoming;
  const soon = next && Date.parse(next.startsAt) - Date.parse(data.now) < SOON_MS;
  const waiting = data.openWorksheets;
  return (
    <Page tabs refresh={reload}>
      <Words kind="title">Welcome back{data.name ? `, ${data.name}` : ""}</Words>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}

      {next ? (
        <View style={{ backgroundColor: colour.navy, borderRadius: 22, padding: 22, gap: 6 }}>
          <Words kind="label" style={{ color: colour.goldLight }}>{soon ? "Your session is soon" : "Your next session"}</Words>
          <Words style={{ fontFamily: font.title, fontSize: 24, lineHeight: 32, color: colour.white }}>{next.when}</Words>
          <Words style={{ color: "#dbe5f2" }}>{next.what}{next.withWhom ? `, with ${next.withWhom}` : ""}. UK time.</Words>
          <View style={{ marginTop: 12 }}>
            {next.place ? <Join place={next.place} /> : <Words kind="small" style={{ color: "#dbe5f2" }}>Your joining link will appear here before the session.</Words>}
          </View>
        </View>
      ) : (
        <Card>
          <Words kind="heading">No sessions booked</Words>
          <Words>Choose a time whenever you're ready.</Words>
          <Button label="Book a session" tone="gold" onPress={() => router.push("/book")} />
        </Card>
      )}

      <NoticeOffer />

      {data.toRate && (
        <Card>
          <Row icon="heart" label="How was your session?" note={`${data.toRate.what}, ${data.toRate.when}`} press={() => router.push({ pathname: "/rate/[id]", params: { id: data.toRate!.id } })} />
        </Card>
      )}

      {later.length > 0 && (
        <Card>
          <Words kind="heading">After that</Words>
          <Words kind="small">Times are UK time.</Words>
          {later.map((a) => (
            <View key={a.id}>
              <Words kind="label">{a.when}</Words>
              <Words kind="small">{a.what}{a.withWhom ? `, with ${a.withWhom}` : ""}</Words>
            </View>
          ))}
        </Card>
      )}

      <Card style={{ gap: 0, paddingVertical: 8 }}>
        {next && <Row icon="calendar" label="Book a session" note={data.remaining > 0 ? `${data.remaining} prepaid ${data.remaining === 1 ? "session" : "sessions"} left` : undefined} press={() => router.push("/book")} />}
        <Row icon="book" label="Worksheets" note={waiting === 0 ? undefined : waiting === 1 ? "One is waiting for you" : `${waiting} are waiting for you`} press={() => router.push("/worksheets")} />
        <Row icon="file" label="Documents" press={() => router.push("/documents")} />
        <Row icon="card" label="Buy sessions" press={() => router.push("/buy")} />
      </Card>
    </Page>
  );
}
