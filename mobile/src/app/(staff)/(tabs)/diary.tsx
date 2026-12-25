import { router } from "expo-router";
import * as React from "react";
import { useLoad } from "@/lib/load";
import { colour } from "@/lib/theme";
import { Chip, Chips, Row } from "@/ui/forms";
import { Button, Card, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Line = { id: string; client: string | null; what: string; withWhom: string };
type Diary = {
  toMark: (Line & { when: string })[];
  days: { label: string; items: (Line & { from: string; to: string; room: boolean })[] }[];
  past: (Line & { when: string; outcome: string; counted: boolean })[];
};

const open = (id: string) => router.push({ pathname: "/session/[id]", params: { id } });
const PAST = 10;

export default function StaffDiary() {
  const [mine, setMine] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const { data, error, refresh, refreshing } = useLoad<Diary>(`/api/mobile/v1/staff/appointments${mine ? "?mine=1" : ""}`);
  const about = (l: Line) => `${l.what}, with ${l.withWhom}`;
  return (
    <Page tabs refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Diary</Words>
      <Chips>
        <Chip label="Everyone" on={!mine} press={() => setMine(false)} />
        <Chip label="Mine" on={mine} press={() => setMine(true)} />
      </Chips>
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice still>{error.message} This may be out of date.</Notice>}
      {data && (
        <>
          {data.toMark.length > 0 && (
            <Card style={{ borderColor: colour.gold, borderWidth: 2, gap: 4 }}>
              <Words kind="heading">To mark</Words>
              <Words kind="small">These have started and still show as booked. Say what happened.</Words>
              {data.toMark.map((a) => <Row key={a.id} label={a.client ?? "A client"} note={`${a.when}. ${about(a)}`} press={() => open(a.id)} />)}
            </Card>
          )}
          {data.days.length === 0 && <Card><Words>Nothing booked{mine ? " with you" : ""}.</Words></Card>}
          {data.days.map((d) => (
            <Card key={d.label} style={{ gap: 4 }}>
              <Words kind="heading">{d.label}</Words>
              {d.items.map((a) => (
                <Row key={a.id} label={`${a.from} to ${a.to}, ${a.client ?? "a client"}`} note={about(a)} tag={!a.room && "Nowhere to meet yet"} press={() => open(a.id)} />
              ))}
            </Card>
          ))}
          <Button label="Your hours and time off" icon="clock" tone="plain" onPress={() => router.push("/hours")} />
          {data.past.length > 0 && (
            <Card style={{ gap: 4 }}>
              <Words kind="heading">Past and cancelled</Words>
              {(all ? data.past : data.past.slice(0, PAST)).map((a) => <Row key={a.id} label={a.client ?? "A client"} note={`${a.when}. ${a.outcome}${a.counted ? ", counted as used" : ""}. ${about(a)}`} press={() => open(a.id)} />)}
              {!all && data.past.length > PAST && <TextButton label={`Show all ${data.past.length}`} onPress={() => setAll(true)} />}
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
