import * as React from "react";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { Check, Choice, Chip, Chips } from "./forms";
import { Button, Card, Field, Notice, Waiting, Words } from "./kit";

type Values = { answer: string; name: string; relationship: string; phone: string; alt: string; country: string; timeZone: string; method: string; methodOther: string };
type Pair = { key: string; label: string };
type Data = {
  contact: Values;
  words: { heading: string; explanation: string; notEntitled: string; limits: string; informed: string; answers: Pair[]; methods: Pair[]; relationships: string[] };
};

/** The Emergency Contact / Next of Kin form, in the website's words. "Prefer not to" is an answer. */
export function ContactForm({ label, saved }: { label: string; saved?: () => void }) {
  const { data, error, refresh } = useLoad<Data>("/api/mobile/v1/details");
  if (!data) return <Waiting error={error} again={() => void refresh()} />;
  return <Filled data={data} label={label} saved={saved} />;
}

const options = (pairs: Pair[]) => pairs.map((p) => ({ value: p.key, label: p.label }));

function Filled({ data, label, saved }: { data: Data; label: string; saved?: () => void }) {
  const { words: w } = data;
  const [v, setV] = React.useState(data.contact);
  // Asked each time they save, never ticked for them.
  const [informed, setInformed] = React.useState(false);
  const { send, busy, message, errors, answer, clear } = useSend();
  const set = (name: keyof Values) => (value: string) => {
    if (answer?.status === "ok") clear();
    setV((now) => ({ ...now, [name]: value }));
  };
  const text = (name: keyof Values) => ({ value: v[name], onChangeText: set(name), error: errors[name], autoComplete: "off" as const });

  const go = async () => {
    const r = await send("/api/mobile/v1/details", { ...v, informed });
    if (r.status === "ok") saved?.();
  };
  return (
    <Card style={{ gap: 16 }}>
      <Words kind="heading">{w.heading}</Words>
      <Words>{w.explanation}</Words>
      <Words>{w.notEntitled}</Words>
      <Choice label="Would you like to give an emergency contact?" options={options(w.answers)} value={v.answer} set={set("answer")} error={errors.answer} />
      {(v.answer === "unable" || v.answer === "prefer_not") && <Words kind="small">That's fine, and it won't stop you booking. You can add someone at any time from Your details.</Words>}
      {v.answer === "provided" && (
        <>
          <Field label="Contact full name" maxLength={120} autoCapitalize="words" {...text("name")} />
          <Field label="Relationship to you" maxLength={80} {...text("relationship")} />
          <Chips>{w.relationships.map((r) => <Chip key={r} label={r} on={v.relationship === r} press={() => set("relationship")(r)} />)}</Chips>
          <Field label="Phone number" hint="Include the international dialling code, for example +44 for the UK." keyboardType="phone-pad" maxLength={40} {...text("phone")} />
          <Field label="Alternative phone or email (optional)" autoCapitalize="none" maxLength={160} {...text("alt")} />
          <Field label="Country" hint="Where they live. They may not be in the same country as you." maxLength={80} {...text("country")} />
          <Field label="Time zone (if known)" placeholder="e.g. Europe/London" autoCapitalize="none" autoCorrect={false} maxLength={64} {...text("timeZone")} />
          <Choice label="Preferred contact method" options={options(w.methods)} value={v.method} set={set("method")} error={errors.method} />
          {v.method === "other" && <Field label="Other contact method" maxLength={120} {...text("methodOther")} />}
          <Words kind="small">{w.limits}</Words>
          <Check label={w.informed} on={informed} set={setInformed} error={errors.informed} />
        </>
      )}
      {message && <Notice>{message}</Notice>}
      {answer?.status === "ok" && <Notice tone="calm">{answer.message}</Notice>}
      <Button label={label} tone="gold" busy={busy} disabled={!v.answer} onPress={() => void go()} />
    </Card>
  );
}
