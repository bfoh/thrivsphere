import * as React from "react";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { Ask } from "@/ui/Ask";
import { Check, Chip, Chips, DateBoxes, TimeOfDay } from "@/ui/forms";
import { Button, Card, Field, Notice, Page, TextButton, Waiting, Words, useBigText } from "@/ui/kit";
import { RoomForm, type Room } from "@/ui/RoomForm";

type Dated = { id: string; when: string; reason: string | null };
type Hours = {
  who: string;
  whose: string;
  staff: { id: string; name: string }[];
  week: { day: number; name: string; hours: { id: string; words: string }[] }[];
  extra: Dated[];
  blocked: Dated[];
  free: { label: string; times: string[] }[];
  room: Room;
};
type Part = "add" | "open" | "block" | "room";
const PATH = "/api/mobile/v1/staff/availability";

export default function StaffHours() {
  const [who, setWho] = React.useState("");
  const big = useBigText();
  const { data, error, refresh, refreshing } = useLoad<Hours>(`${PATH}${who ? `?who=${who}` : ""}`);
  const [part, setPart] = React.useState<Part | null>(null);
  const [done, setDone] = React.useState<{ at: Part; words: string } | null>(null);
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;

  const finish = (at: Part) => (words: string) => {
    setDone({ at, words });
    setPart(null);
    void refresh();
  };
  const show = (p: Part) => {
    setDone(null);
    setPart(p);
  };
  const form = (at: Part) => ({ who: data.who, done: finish(at), stop: () => setPart(null) });
  const said = (at: Part) => done?.at === at && <Notice tone="calm">{done.words}</Notice>;
  return (
    // Another person's hours are another page: nothing half filled in may cross over.
    <Page back key={data.who} refresh={{ on: refreshing, go: () => void refresh() }}>
      <View>
        <Words kind="title">{data.whose} hours</Words>
        <Words kind="small">UK time, and it follows the clocks: 6pm stays 6pm. Clients are offered every practitioner&apos;s free times together.</Words>
      </View>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}
      {data.staff.length > 1 && (
        <Chips>
          {data.staff.map((s) => <Chip key={s.id} label={s.name} on={s.id === data.who} press={() => {
            setPart(null);
            setDone(null);
            setWho(s.id);
          }} />)}
        </Chips>
      )}

      <Card>
        <Words kind="heading">Every week</Words>
        {data.week.map((d) => (
          <View key={d.day} style={big ? undefined : { flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <Words kind="label" style={big ? { paddingTop: 12 } : { width: 96, paddingVertical: 12 }}>{d.name}</Words>
            <View style={!big && { flex: 1 }}>
              {d.hours.length === 0 && <Words kind="small" style={{ paddingVertical: 12 }}>Closed</Words>}
              {d.hours.map((h) => <Entry key={h.id} words={h.words} name={`${d.name}, ${h.words}`} body={{ what: "remove", ruleId: h.id }} done={finish("add")} />)}
            </View>
          </View>
        ))}
        {said("add")}
        {part === "add" ? <AddHours {...form("add")} week={data.week} /> : <Button label="Add weekly hours" tone="plain" onPress={() => show("add")} />}
      </Card>

      <Card>
        <Words kind="heading">Time off</Words>
        <Words kind="small">Leave, training, or anything else that overrides the week.</Words>
        {data.blocked.length === 0 && <Words>Nothing blocked.</Words>}
        {data.blocked.map((e) => <Entry key={e.id} words={e.when} note={e.reason} name={e.when} body={{ what: "clear", exceptionId: e.id }} done={finish("block")} />)}
        {said("block")}
        {part === "block" ? <OneDay {...form("block")} what="block" /> : <Button label="Block time" tone="plain" onPress={() => show("block")} />}
      </Card>

      <Card>
        <Words kind="heading">Extra hours</Words>
        <Words kind="small">Times on one date, outside the week.</Words>
        {data.extra.length === 0 && <Words>No extra hours.</Words>}
        {data.extra.map((e) => <Entry key={e.id} words={e.when} note={e.reason} name={e.when} body={{ what: "clear", exceptionId: e.id }} done={finish("open")} />)}
        {said("open")}
        {part === "open" ? <OneDay {...form("open")} what="open" /> : <Button label="Open extra hours" tone="plain" onPress={() => show("open")} />}
      </Card>

      <Card>
        <Words kind="heading">Where sessions are held</Words>
        {said("room")}
        <Words>{data.room.words ? `${data.room.words}, for every new booking.` : "Not set. Clients will see nowhere to join until it is."}</Words>
        {part === "room" ? (
          <RoomForm path={PATH} room={data.room} extra={{ practitionerId: data.who }} booked done={finish("room")} />
        ) : (
          <TextButton label={data.room.words ? "Change where" : "Add a room"} onPress={() => show("room")} />
        )}
      </Card>

      <Card>
        <Words kind="heading">What clients can book</Words>
        <Words kind="small">The next 14 days.</Words>
        {data.free.length === 0 && <Words>No times. Check the week, extra hours and time off.</Words>}
        {data.free.map((d) => (
          <View key={d.label} accessible>
            <Words kind="label">{d.label}</Words>
            <Words kind="small">{d.times.join("  ·  ")}</Words>
          </View>
        ))}
      </Card>
    </Page>
  );
}

/** Hours already there, with a way to take them out that asks first. */
function Entry({ words, note, name, body, done }: { words: string; note?: string | null; name: string; body: object; done: (message: string) => void }) {
  const [asking, setAsking] = React.useState(false);
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Words>{words}</Words>
          {note && <Words kind="small">{note}</Words>}
        </View>
        {!asking && <TextButton label="Remove" name={`Remove ${name}`} onPress={() => setAsking(true)} />}
      </View>
      {asking && <Ask path={PATH} question={{ ask: `Remove ${name}? Sessions already booked stay booked.`, yes: "Remove", no: "Keep", danger: true, body }} done={done} stop={() => setAsking(false)} />}
    </View>
  );
}

type Form = { who: string; done: (message: string) => void; stop: () => void };

function End({ who, done, stop, body, save, wrong }: Form & { body: object; save: string; wrong: string | null }) {
  const { send, busy, message } = useSend();
  const go = async () => {
    const r = await send(PATH, { practitionerId: who, ...body });
    if (r.status === "ok") done(r.message ?? "Saved.");
  };
  return (
    <>
      {wrong && <Words kind="small">{wrong}</Words>}
      {message && <Notice>{message}</Notice>}
      <Button label={save} busy={busy} disabled={!!wrong} onPress={() => void go()} />
      <Button label="Go back" tone="plain" disabled={busy} onPress={stop} />
    </>
  );
}

const ORDER = "The end needs to be after the start.";

function AddHours({ week, ...form }: Form & { week: Hours["week"] }) {
  const [day, setDay] = React.useState(1);
  const [from, setFrom] = React.useState("18:00");
  const [to, setTo] = React.useState("20:00");
  return (
    <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Day" style={{ gap: 7 }}>
        <Words kind="label">Day</Words>
        <Chips>{week.map((d) => <Chip key={d.day} label={d.name.slice(0, 3)} name={d.name} on={d.day === day} press={() => setDay(d.day)} />)}</Chips>
      </View>
      <TimeOfDay label="From" value={from} set={setFrom} />
      <TimeOfDay label="To" value={to} set={setTo} />
      <End {...form} save="Add these hours" wrong={to <= from ? ORDER : null} body={{ what: "add", dayOfWeek: day, startTime: from, endTime: to }} />
    </>
  );
}

function OneDay({ what, ...form }: Form & { what: "open" | "block" }) {
  const [date, setDate] = React.useState("");
  const [allDay, setAllDay] = React.useState(what === "block");
  const [from, setFrom] = React.useState("10:00");
  const [to, setTo] = React.useState("13:00");
  const [reason, setReason] = React.useState("");
  // Days written year first sort as words do.
  const past = date !== "" && date < new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const times = allDay ? {} : { startTime: from, endTime: to };
  return (
    <>
      <DateBoxes label="Date" set={setDate} error={past ? "That day has gone." : undefined} />
      {what === "block" && <Check label="All day" on={allDay} set={setAllDay} />}
      {!allDay && (
        <>
          <TimeOfDay label="From" value={from} set={setFrom} />
          <TimeOfDay label="To" value={to} set={setTo} />
        </>
      )}
      {what === "block" && <Field label="Reason (optional)" hint="Seen by staff only." placeholder="Leave, training" value={reason} onChangeText={setReason} maxLength={200} />}
      <End {...form} save={what === "block" ? "Block this time" : "Open these hours"} wrong={!date || past ? "Give the day, month and full year." : !allDay && to <= from ? ORDER : null} body={{ what, date, reason, ...times }} />
    </>
  );
}
