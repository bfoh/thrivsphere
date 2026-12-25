import { router, useLocalSearchParams } from "expo-router";
import * as Linking from "expo-linking";
import * as React from "react";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { Ask } from "@/ui/Ask";
import { Choice, Fact, Row } from "@/ui/forms";
import { Button, Card, Field, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Option = { value: string; label: string };
type Person = { id: string; name: string };
type Enquiry = {
  reference: string;
  name: string;
  about: string;
  received: string;
  status: string;
  statusWords: string;
  clientId: string | null;
  email: string;
  phone: string | null;
  facts: [string, string][];
  message: { label: string; words: string } | null;
  statuses: Option[];
  channels: Option[];
  assignedTo: string;
  staff: Person[];
  practitioners: Person[] | null;
  history: { id: string; kind: string; words: string | null; by: string }[];
};
type Part = "status" | "assign" | "contact" | "note" | "link";

export default function StaffEnquiry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const path = `/api/mobile/v1/staff/enquiries/${encodeURIComponent(id)}`;
  const { data: e, error, refresh } = useLoad<Enquiry>(path);
  const [part, setPart] = React.useState<Part | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  if (!e) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;

  const finished = (message: string) => {
    setDone(message);
    setPart(null);
    void refresh();
  };
  const show = (p: Part) => {
    setDone(null);
    setPart(p);
  };
  const form = { path, done: finished, stop: () => setPart(null) };
  const people = (first: string, list: Person[]) => [{ value: "", label: first }, ...list.map((p) => ({ value: p.id, label: p.name }))];
  return (
    <Page back>
      <View>
        <Words kind="title">{e.name}</Words>
        <Words kind="small">{e.reference}. {e.about}. Received {e.received}</Words>
      </View>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}
      <Card>
        {e.message && (
          <View>
            <Words kind="small">{e.message.label}</Words>
            <Words selectable>{e.message.words}</Words>
          </View>
        )}
        <Fact label="Email">{e.email}</Fact>
        <Fact label="Phone">{e.phone ?? "Not given"}</Fact>
        {e.facts.map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}
        {e.phone && <Button label="Call them" icon="phone" tone="plain" onPress={() => void Linking.openURL(`tel:${e.phone!.replace(/[^\d+]/g, "")}`)} />}
        {e.clientId && <Row label="Client summary" press={() => router.push({ pathname: "/person/[id]", params: { id: e.clientId! } })} />}
      </Card>

      {done && <Notice tone="calm">{done}</Notice>}
      <Card>
        <Words kind="heading">Handling</Words>
        <Fact label="Status">{e.statusWords}</Fact>
        <Fact label="With">{e.staff.find((s) => s.id === e.assignedTo)?.name ?? "Nobody yet"}</Fact>
        {part === null && (
          <View>
            <TextButton label="Log a call or message" onPress={() => show("contact")} />
            <TextButton label="Add a note" onPress={() => show("note")} />
            <TextButton label="Change the status" onPress={() => show("status")} />
            <TextButton label="Give it to someone" onPress={() => show("assign")} />
            {e.practitioners && <TextButton label="Send the booking link" onPress={() => show("link")} />}
          </View>
        )}
        {part === "status" && <Pick {...form} what="status" name="status" label="Status" options={e.statuses} start={e.statuses.some((s) => s.value === e.status) ? e.status : ""} save="Update" />}
        {part === "assign" && <Pick {...form} what="assign" name="assignedTo" label="Assigned to" options={people("Nobody yet", e.staff)} start={e.assignedTo} save="Assign" />}
        {part === "contact" && <Contact {...form} channels={e.channels} />}
        {part === "note" && <Note {...form} />}
        {part === "link" && e.practitioners && <BookingLink {...form} email={e.email} options={people("First available", e.practitioners)} />}
      </Card>

      <Card style={{ gap: 14 }}>
        <Words kind="heading">History</Words>
        {e.history.length === 0 && <Words kind="small">Nothing recorded yet.</Words>}
        {e.history.map((h) => (
          <View key={h.id} accessible>
            <Words kind="label">{h.kind}</Words>
            {h.words && <Words>{h.words}</Words>}
            <Words kind="small">{h.by}</Words>
          </View>
        ))}
      </Card>
    </Page>
  );
}

type Form = { path: string; done: (message: string) => void; stop: () => void };

/** What every small form here ends with. */
function End({ path, done, stop, body, save, ready }: Form & { body: object; save: string; ready: boolean }) {
  const { send, busy, message } = useSend();
  const go = async () => {
    const r = await send(path, body);
    if (r.status === "ok") done(r.message ?? "Saved.");
  };
  return (
    <>
      {message && <Notice>{message}</Notice>}
      <Button label={save} busy={busy} disabled={!ready} onPress={() => void go()} />
      <Button label="Go back" tone="plain" disabled={busy} onPress={stop} />
    </>
  );
}

function Pick({ what, name, label, options, start, save, ...form }: Form & { what: string; name: string; label: string; options: Option[]; start: string; save: string }) {
  const [value, setValue] = React.useState(start);
  return (
    <>
      <Choice label={label} options={options} value={value} set={setValue} />
      <End {...form} save={save} ready={value !== start} body={{ what, [name]: value }} />
    </>
  );
}

function Contact({ channels, ...form }: Form & { channels: Option[] }) {
  const [channel, setChannel] = React.useState("phone");
  const [outcome, setOutcome] = React.useState("");
  return (
    <>
      <Choice label="How" options={channels} value={channel} set={setChannel} />
      <Field label="Outcome" hint="Say briefly how it went. No health details here." value={outcome} onChangeText={setOutcome} multiline maxLength={1000} />
      <End {...form} save="Log contact" ready={outcome.trim() !== ""} body={{ what: "contact", channel, outcome }} />
    </>
  );
}

function Note(form: Form) {
  const [note, setNote] = React.useState("");
  return (
    <>
      <Field label="Internal note" hint="Seen by staff only, never by the enquirer." value={note} onChangeText={setNote} multiline maxLength={2000} />
      <End {...form} save="Add note" ready={note.trim() !== ""} body={{ what: "note", note }} />
    </>
  );
}

function BookingLink({ email, options, ...form }: Form & { email: string; options: Option[] }) {
  const [who, setWho] = React.useState("");
  return (
    <>
      <Choice label="Book with" options={options} value={who} set={setWho} />
      <Ask {...form} question={{ ask: `This emails ${email} the link to book and pay for their Initial Wellbeing Consultation.`, yes: "Send the booking link", body: { what: "link", practitionerId: who } }} />
    </>
  );
}
