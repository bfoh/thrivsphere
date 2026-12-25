import * as React from "react";
import { Linking, View } from "react-native";
import { useLoad } from "@/lib/load";
import { useMe } from "@/lib/me";
import { useSend, type Answer } from "@/lib/send";
import { colour } from "@/lib/theme";
import { NOT_CRISIS } from "@/lib/help";
import { CloseAccount, SignOut } from "@/ui/Account";
import { Check, DateBoxes, openPage } from "@/ui/forms";
import { Button, Card, Field, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Step = "age" | "intake" | "consent";
type Consent = { name: string; title: string; href: string; text: string };
type Data = { step: Step | "complete"; steps: { key: Step; label: string; title: string; about: string }[]; supportAreas?: string[]; consents?: Consent[] };
type Refused = { title: string; words: string[]; options: { name: string; phone?: string; detail: string; urgent?: boolean }[] };
type Sent = Answer & Partial<Refused>;

/** Registering, in the website's own steps and words. The server decides which step is next. */
export default function Register() {
  const { data, error, refresh } = useLoad<Data>("/api/mobile/v1/register");
  const { again } = useMe();
  const { send, busy, message, errors, answer, clear } = useSend<Sent>();
  const step = data?.step;
  React.useEffect(() => {
    if (step === "complete") again();
    // `again` is new on every render, and asking twice would do no harm but blink.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  if (answer?.status === "refused") return <TooYoung {...(answer as Refused)} />;
  if (!data || data.step === "complete") return <Page><Waiting error={error} again={() => void refresh()} /></Page>;

  const at = data.steps.findIndex((s) => s.key === data.step);
  const go = async (values: object) => {
    const r = await send("/api/mobile/v1/register", { step: data.step, ...values });
    if (r.status !== "ok") return;
    await refresh();
    clear();
  };
  const props = { go: (v: object) => void go(v), busy, message, errors };
  return (
    // A new page for each step, so that it starts at the top.
    <Page key={data.step}>
      <Words kind="small">Step {at + 1} of {data.steps.length}: {data.steps[at].label}</Words>
      <Words kind="title">{data.steps[at].title}</Words>
      <Words>{data.steps[at].about}</Words>
      {data.step === "age" ? <Age {...props} /> : data.step === "intake" ? <Intake areas={data.supportAreas ?? []} {...props} /> : <Consents items={data.consents ?? []} {...props} />}
      <SignOut />
      <CloseAccount />
    </Page>
  );
}

type Props = { go: (values: object) => void; busy: boolean; message: string | null; errors: Record<string, string> };

function Age({ go, busy, message, errors }: Props) {
  const [preferredName, setName] = React.useState("");
  const [dateOfBirth, setBorn] = React.useState("");
  const [confirmAdult, setAdult] = React.useState(false);
  return (
    <Card style={{ gap: 18 }}>
      <Field label="What should we call you?" hint="First name is fine." value={preferredName} onChangeText={setName} error={errors.preferredName} autoComplete="given-name" maxLength={80} />
      <DateBoxes label="Date of birth" set={setBorn} error={errors.dateOfBirth} />
      <Words kind="small">We ask because ThriveSphere is only able to support adults aged 18 and over.</Words>
      <Check label="I confirm I am aged 18 or over." on={confirmAdult} set={setAdult} error={errors.confirmAdult} />
      {message && <Notice>{message}</Notice>}
      <Button label="Continue" tone="gold" busy={busy} onPress={() => go({ preferredName, dateOfBirth, confirmAdult })} />
    </Card>
  );
}

function Intake({ areas, go, busy, message, errors }: Props & { areas: string[] }) {
  const [v, setV] = React.useState<Record<string, string>>({});
  const [picked, setPicked] = React.useState<string[]>([]);
  const [safe, setSafe] = React.useState(false);
  const text = (name: string) => ({ value: v[name] ?? "", onChangeText: (t: string) => setV((now) => ({ ...now, [name]: t })), error: errors[name] });
  return (
    <Card style={{ gap: 18 }}>
      <Notice still tone="calm">Share only what feels comfortable. You can leave anything blank and tell us in your own time. Nothing here is a test, and there are no wrong answers.</Notice>
      <Field label="What brings you to ThriveSphere? (optional)" hint="You can talk about it in your consultation instead." multiline {...text("presentingConcern")} />
      <View style={{ gap: 8 }}>
        <Words kind="label">Which of these feel relevant right now? (tick any)</Words>
        {areas.map((a) => <Check key={a} label={a} on={picked.includes(a)} set={(on) => setPicked((now) => (on ? [...now, a] : now.filter((x) => x !== a)))} />)}
      </View>
      <Field label="What would you like to be different? (optional)" multiline {...text("hopingToAchieve")} />
      <Field label="Your pronouns (optional)" placeholder="e.g. she/her, he/him, they/them" autoCapitalize="none" {...text("pronouns")} />
      <Field label="Gender, if you'd like to say (optional)" {...text("genderSelfDescribed")} />
      <Field label="Phone number (optional)" keyboardType="phone-pad" autoComplete="tel" {...text("phone")} />
      <Check label="It is safe to call me or leave a voicemail on this number." on={safe} set={setSafe}>
        <Words kind="small">Please leave this unticked if someone else might see or hear your messages. We will follow whatever you tell us here.</Words>
      </Check>
      <Field label="Anything we should know about contacting you safely? (optional)" multiline {...text("contactNotes")} />
      <Field label="Your GP practice (optional)" hint="Helps us signpost you if you need NHS support." {...text("gpPractice")} />
      <Field label="Anything that would make sessions work better for you? (optional)" multiline {...text("accessibilityNeeds")} />
      {message && <Notice>{message}</Notice>}
      <Button label="Continue" tone="gold" busy={busy} onPress={() => go({ ...v, supportAreas: picked, safeToContactByPhone: safe })} />
    </Card>
  );
}

function Consents({ items, go, busy, message, errors }: Props & { items: Consent[] }) {
  const [on, setOn] = React.useState<Record<string, boolean>>({});
  return (
    <Card style={{ gap: 18 }}>
      <Words>Please read each of these. They are short, and they matter.</Words>
      {items.map((c) => (
        <Check key={c.name} label={c.text} on={!!on[c.name]} set={(v) => setOn((now) => ({ ...now, [c.name]: v }))} error={errors[c.name]}>
          <TextButton label={`Read ${c.title}`} onPress={() => openPage(c.href)} />
        </Check>
      ))}
      <View style={{ backgroundColor: colour.navy, borderRadius: 12, padding: 16 }}>
        <Words style={{ color: colour.white }}>{NOT_CRISIS} If you need help right now, call 999 or Samaritans on 116 123.</Words>
      </View>
      <Words kind="small">You can withdraw your consent at any time, without explaining why. Just email us.</Words>
      {message && <Notice>{message}</Notice>}
      <Button label="Agree and finish" tone="gold" busy={busy} onPress={() => go(on)} />
    </Card>
  );
}

function TooYoung({ title, words, options }: Refused) {
  return (
    <Page>
      <Words kind="title">{title}</Words>
      {words.map((w) => <Words key={w}>{w}</Words>)}
      {options.map((o) => {
        const digits = o.phone?.replace(/\D/g, "");
        return (
          <Card key={o.name} style={o.urgent && { borderColor: colour.danger }}>
            <Words kind="heading">{o.name}</Words>
            <Words>{o.detail}</Words>
            {o.phone && <Button label={o.phone.startsWith("Text") ? o.phone : `Call ${o.phone}`} icon={o.phone.startsWith("Text") ? "message" : "phone"} tone={o.urgent ? "danger" : "navy"} onPress={() => void Linking.openURL(`${o.phone!.startsWith("Text") ? "sms" : "tel"}:${digits}`).catch(() => {})} />}
          </Card>
        );
      })}
      <SignOut />
      <CloseAccount />
    </Page>
  );
}
