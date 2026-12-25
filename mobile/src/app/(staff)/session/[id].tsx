import { router, useLocalSearchParams } from "expo-router";
import * as React from "react";
import { useLoad } from "@/lib/load";
import { Ask, type Question } from "@/ui/Ask";
import { Choice, Fact, Row } from "@/ui/forms";
import { Button, Card, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";
import { RoomForm, type Room } from "@/ui/RoomForm";

type Session = {
  when: string;
  what: string;
  client: string | null;
  clientId: string;
  practitionerId: string;
  withWhom: string;
  outcome: string | null;
  counted: boolean;
  booked: boolean;
  started: boolean;
  ended: boolean;
  staff: { id: string; name: string }[];
  room: Room;
};

const mark = (status: string) => ({ what: "status", status });
const ATTENDED: Question = { ask: "Mark this session as attended? This can't be changed afterwards.", yes: "Yes, they attended", body: mark("completed") };
const MISSED: Question = { ask: "Mark this session as missed? It will count as used, and you can choose not to count it afterwards.", yes: "Yes, they missed it", body: mark("no_show") };
const CANCEL: Question = {
  ask: "Cancel this session for ThriveSphere? The client gets the session back. We email them, unless they've turned emails off.",
  yes: "Yes, cancel it",
  no: "Keep it",
  danger: true,
  body: mark("cancelled_by_service"),
};
const UNCOUNT: Question = { ask: "Stop counting this session as used? It goes back to the client's account.", yes: "Yes, don't count it", body: { what: "uncount" } };

export default function StaffSession() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const path = `/api/mobile/v1/staff/appointments/${encodeURIComponent(id)}`;
  const { data, error, refresh } = useLoad<Session>(path);
  const [question, setQuestion] = React.useState<Question | null>(null);
  const [open, setOpen] = React.useState<"who" | "room" | null>(null);
  const [who, setWho] = React.useState("");
  const [done, setDone] = React.useState<string | null>(null);
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;

  const finished = (message: string) => {
    setDone(message);
    setQuestion(null);
    setOpen(null);
    void refresh();
  };
  const ask = (q: Question) => {
    setDone(null);
    setQuestion(q);
  };
  // Who has it, and where, no longer matter once it is over.
  const changeable = data.booked && !data.ended;
  const others = data.staff.filter((s) => s.id !== data.practitionerId);
  return (
    <Page back>
      <Words kind="title">{data.client ?? "A client"}</Words>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}
      {done && <Notice tone="calm">{done}</Notice>}
      <Card>
        <Fact label="When">{data.when}</Fact>
        <Fact label="Session">{data.what}</Fact>
        <Fact label="With">{data.withWhom}</Fact>
        {data.booked && <Fact label="Where">{data.room.words ?? "Nowhere to meet yet"}</Fact>}
        {data.outcome && <Fact label="Outcome">{`${data.outcome}${data.counted ? ", counted as used" : ""}`}</Fact>}
        <Row label="Client summary" press={() => router.push({ pathname: "/person/[id]", params: { id: data.clientId } })} />
      </Card>

      {data.booked && (
        <Card>
          <Words kind="heading">{data.started ? "What happened?" : "Change this session"}</Words>
          {question ? (
            <Ask path={path} question={question} done={finished} stop={() => setQuestion(null)} />
          ) : (
            <>
              {data.started && <Button label="They attended" onPress={() => ask(ATTENDED)} />}
              {data.started && <Button label="They missed it" tone="plain" onPress={() => ask(MISSED)} />}
              <TextButton label="Cancel this session" onPress={() => ask(CANCEL)} />
            </>
          )}
        </Card>
      )}
      {data.counted && (
        <Card>
          {question ? <Ask path={path} question={question} done={finished} stop={() => setQuestion(null)} /> : <TextButton label="Don't count it as used" onPress={() => ask(UNCOUNT)} />}
        </Card>
      )}

      {changeable && others.length > 0 && (
        <Card>
          <Words kind="heading">Give it to a colleague</Words>
          {open !== "who" ? (
            <TextButton label="Choose a colleague" onPress={() => setOpen("who")} />
          ) : (
            <>
              <Choice label="Colleague" options={others.map((s) => ({ value: s.id, label: s.name }))} value={who} set={setWho} />
              {who !== "" && <Ask key={who} path={path} question={{ ask: `${others.find((s) => s.id === who)?.name} will be told a session is now theirs.`, yes: "Give it to them", body: { what: "reassign", practitionerId: who } }} done={finished} stop={() => setOpen(null)} />}
            </>
          )}
        </Card>
      )}
      {changeable && (
        <Card>
          <Words kind="heading">Where it takes place</Words>
          {open !== "room" ? <TextButton label={data.room.words ? "Change where" : "Add a room"} onPress={() => setOpen("room")} /> : <RoomForm path={path} room={data.room} done={finished} />}
        </Card>
      )}
    </Page>
  );
}
