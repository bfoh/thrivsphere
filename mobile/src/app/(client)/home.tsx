import { openBrowserAsync } from "expo-web-browser";
import { View } from "react-native";
import { SITE } from "@/lib/config";
import { useLoad } from "@/lib/load";
import { useMe } from "@/lib/me";
import { colour, font } from "@/lib/theme";
import { Icon } from "@/ui/Icon";
import { Join, type Place } from "@/ui/Join";
import { Button, Card, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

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
  const { me } = useMe();
  return me?.step === "complete" ? <Ready /> : <Unfinished />;
}

function Unfinished() {
  const { me, again } = useMe();
  return (
    <Page tabs>
      <Words kind="title">Welcome{me?.name ? `, ${me.name}` : ""}</Words>
      <Words>Before your first session, please finish registering. You'll confirm you're 18 or over, tell us a little about what brings you here, and read our policies.</Words>
      <Button label="Finish on thrivsphere.org" onPress={() => void openBrowserAsync(`${SITE}/portal/register`).then(again, again)} />
      <TextButton label="I've finished" onPress={again} />
    </Page>
  );
}

function Ready() {
  const { data, error, refresh, refreshing } = useLoad<Home>("/api/mobile/v1/home");
  const reload = { on: refreshing, go: () => void refresh() };
  if (!data) return <Page tabs refresh={reload}><Waiting error={error} again={() => void refresh()} /></Page>;

  const [next, ...later] = data.upcoming;
  const soon = next && Date.parse(next.startsAt) - Date.parse(data.now) < SOON_MS;
  return (
    <Page tabs refresh={reload}>
      <Words kind="title">Welcome back{data.name ? `, ${data.name}` : ""}</Words>
      {error && <Notice>{error.message} This may be out of date.</Notice>}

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
          <TextButton label="Book on thrivsphere.org" onPress={() => void openBrowserAsync(`${SITE}/portal/book`)} />
        </Card>
      )}

      {later.length > 0 && (
        <Card>
          <Words kind="heading">After that</Words>
          {later.map((a) => (
            <View key={a.id}>
              <Words kind="label">{a.when}</Words>
              <Words kind="small">{a.what}{a.withWhom ? `, with ${a.withWhom}` : ""}</Words>
            </View>
          ))}
        </Card>
      )}

      {data.remaining > 0 && (
        <Card style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
          <Words style={{ fontFamily: font.title, fontSize: 34, lineHeight: 42, color: colour.link }}>{data.remaining}</Words>
          <Words style={{ flex: 1 }}>{data.remaining === 1 ? "prepaid session left to book" : "prepaid sessions left to book"}</Words>
        </Card>
      )}

      {data.openWorksheets > 0 && (
        <Card style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <Icon name="book" color={colour.link} />
          <View style={{ flex: 1 }}>
            <Words kind="label">{data.openWorksheets === 1 ? "A worksheet is waiting for you" : `${data.openWorksheets} worksheets are waiting for you`}</Words>
            <TextButton label="Open on thrivsphere.org" onPress={() => void openBrowserAsync(`${SITE}/portal/worksheets`)} />
          </View>
        </Card>
      )}
    </Page>
  );
}
