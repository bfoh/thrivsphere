import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { useMe } from "@/lib/me";
import { colour } from "@/lib/theme";
import { Join, type Place } from "@/ui/Join";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Today = {
  date: string;
  sessions: { id: string; from: string; to: string; phase: "upcoming" | "now" | "to-close" | "done"; missed: boolean; what: string; client: string | null; mine: boolean; withWhom: string; place: Place; hasRoom: boolean }[];
  next: { date: string; from: string; client: string | null; withWhom: string } | null;
  waiting: { enquiries: number; toClose: number };
};

const PHASE = { upcoming: null, now: "Now", "to-close": "Needs marking", done: "Attended" } as const;

export default function StaffToday() {
  const { me } = useMe();
  const { data, error, refresh, refreshing } = useLoad<Today>("/api/mobile/v1/staff/today");
  const reload = { on: refreshing, go: () => void refresh() };
  if (!data) return <Page tabs refresh={reload}><Waiting error={error} again={() => void refresh()} /></Page>;

  const { sessions, next, waiting } = data;
  const jobs = [
    waiting.enquiries > 0 && `${waiting.enquiries} new ${waiting.enquiries === 1 ? "enquiry" : "enquiries"}`,
    waiting.toClose > 0 && `${waiting.toClose} ${waiting.toClose === 1 ? "session needs" : "sessions need"} marking as attended or missed`,
  ].filter((j): j is string => !!j);
  return (
    <Page tabs refresh={reload}>
      <View>
        <Words kind="title">{me?.name ? `Hello, ${me.name}` : "Today"}</Words>
        <Words kind="small">{data.date}. UK time.</Words>
      </View>
      {error && <Notice>{error.message} This may be out of date.</Notice>}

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
              {phase && (
                <View style={{ backgroundColor: s.phase === "to-close" || s.missed ? colour.goldWash : colour.tealWash, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 }}>
                  <Words kind="small" style={{ color: colour.navy }}>{phase}</Words>
                </View>
              )}
            </View>
            <Words>{s.client ?? "A client"}</Words>
            <Words kind="small">{s.what}{s.mine ? "" : `, with ${s.withWhom}`}</Words>
            {s.mine && s.place && <Join place={s.place} label="Open the session" />}
            {s.mine && !s.hasRoom && <Words kind="small" style={{ color: colour.danger }}>There is no meeting room for this session yet.</Words>}
          </Card>
        );
      })}
      {jobs.length > 0 && (
        <Card>
          <Words kind="heading">Waiting on the website</Words>
          {jobs.map((j) => <Words key={j}>{j}</Words>)}
        </Card>
      )}
    </Page>
  );
}
