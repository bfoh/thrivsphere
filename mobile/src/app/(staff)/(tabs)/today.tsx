import { router } from "expo-router";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { useMe } from "@/lib/me";
import { colour } from "@/lib/theme";
import { Join, type Place } from "@/ui/Join";
import { Row } from "@/ui/forms";
import { Card, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";
import { NoticeOffer } from "@/ui/Notices";
import { Tag } from "@/ui/Tag";

type Today = {
  date: string;
  sessions: { id: string; from: string; to: string; phase: "upcoming" | "now" | "to-close" | "done"; missed: boolean; what: string; client: string | null; clientId: string | null; mine: boolean; withWhom: string; place: Place; hasRoom: boolean }[];
  next: { date: string; from: string; client: string | null; withWhom: string } | null;
  waiting: { enquiries: number; toClose: number; messages: number };
};

const PHASE = { upcoming: null, now: "Now", "to-close": "Needs marking", done: "Attended" } as const;

export default function StaffToday() {
  const { me } = useMe();
  const { data, error, refresh, refreshing } = useLoad<Today>("/api/mobile/v1/staff/today");
  const reload = { on: refreshing, go: () => void refresh() };
  if (!data) return <Page tabs refresh={reload}><Waiting error={error} again={() => void refresh()} /></Page>;

  const { sessions, next, waiting } = data;
  const jobs = [
    { n: waiting.messages, words: waiting.messages === 1 ? "conversation waiting for an answer" : "conversations waiting for an answer", to: "/inbox" },
    { n: waiting.enquiries, words: waiting.enquiries === 1 ? "new enquiry" : "new enquiries", to: "/enquiries" },
    { n: waiting.toClose, words: waiting.toClose === 1 ? "session needs marking as attended or missed" : "sessions need marking as attended or missed", to: "/diary" },
  ] as const;
  const jobsLeft = jobs.filter((j) => j.n > 0);
  return (
    <Page tabs refresh={reload}>
      <View>
        <Words kind="title">{me?.name ? `Hello, ${me.name}` : "Today"}</Words>
        <Words kind="small">{data.date}. UK time.</Words>
      </View>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}

      {sessions.length === 0 && (
        <Card>
          <Words kind="heading">No sessions today</Words>
          {next && <Words>Next: {next.date}, {next.from}, {next.client ?? "a client"}{next.withWhom === "you" ? "" : ` with ${next.withWhom}`}.</Words>}
        </Card>
      )}
      {sessions.map((s) => {
        const phase = s.missed ? "Missed" : PHASE[s.phase];
        return (
          <Card key={s.id} style={s.phase === "now" && s.mine ? { borderColor: colour.tealDeep, borderWidth: 2 } : undefined}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Words kind="heading">{s.from} to {s.to}</Words>
              {phase && <Tag tone={s.phase === "to-close" || s.missed ? "look" : "calm"}>{phase}</Tag>}
            </View>
            <Words>{s.client ?? "A client"}</Words>
            <Words kind="small">{s.what}{s.mine ? "" : `, with ${s.withWhom}`}</Words>
            {s.mine && s.place && <Join place={s.place} label="Open the session" which={`${s.from}, ${s.client ?? "a client"}`} />}
            {s.mine && !s.hasRoom && <Words kind="small" style={{ color: colour.danger }}>There is no meeting room for this session yet.</Words>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 22 }}>
              <TextButton label={s.phase === "to-close" ? "Say what happened" : "Session details"} name={`${s.phase === "to-close" ? "Say what happened" : "Session details"}, ${s.from}, ${s.client ?? "a client"}`} onPress={() => router.push({ pathname: "/session/[id]", params: { id: s.id } })} />
              {s.clientId && <TextButton label="Client summary" name={`Client summary, ${s.client ?? "a client"}`} onPress={() => router.push({ pathname: "/person/[id]", params: { id: s.clientId! } })} />}
            </View>
          </Card>
        );
      })}
      <NoticeOffer />
      {jobsLeft.length > 0 && (
        <Card style={{ gap: 4 }}>
          <Words kind="heading">Waiting</Words>
          {jobsLeft.map((j) => <Row key={j.to} label={`${j.n} ${j.words}`} press={() => router.push(j.to)} />)}
        </Card>
      )}
    </Page>
  );
}
