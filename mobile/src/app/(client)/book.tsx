import { router, useLocalSearchParams } from "expo-router";
import * as React from "react";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { pay } from "@/lib/pay";
import { useSend, type Answer } from "@/lib/send";
import { Check, Choice, Fact, TimePicker, openPage, type Chosen, type Groups } from "@/ui/forms";
import { Booked } from "@/ui/Booked";
import { ContactForm } from "@/ui/ContactForm";
import { Button, Card, ErrorLine, Field, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Checkout = { name: string; planSlug: string; listPence: number; pricePence: number; discountLabel: string | null; minutes: number; noticePeriod: string; heardVia: [string, string][] };
type Data = {
  title: string;
  about: string;
  note: string | null;
  first: { why: "closed"; words: string } | { why: "contact" } | { why: "pay" } | null;
  offerChat: { minutes: number } | null;
  groups: Groups;
  practitioners: { id: string; name: string }[];
  intro: { name: string; minutes: number } | null;
  checkout: Checkout | null;
};
type Result = Answer & { url?: string };

export default function Book() {
  const { chat } = useLocalSearchParams<{ chat?: string }>();
  const { data, error, refresh } = useLoad<Data>(`/api/mobile/v1/book${chat === "1" ? "?chat=1" : ""}`);
  const [chosen, setChosen] = React.useState<Chosen | null>(null);
  const { send, busy, message, answer } = useSend<Result>();

  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  if (answer?.status === "ok") return <Booked words={answer.message ?? ""} />;

  const book = async (what: string, more: object = {}) => {
    const r = await send("/api/mobile/v1/book", { what, startsAt: chosen?.startsAt ?? "", practitionerId: chosen?.practitionerId ?? "", ...more });
    if (r.status === "pay" && r.url) await pay(r.url, true);
    // Someone else may have just taken it.
    else if (r.status === "error") void refresh();
  };
  // A time that has gone since it was chosen can't be booked.
  const still = chosen && data.groups.some((g) => g.slots.some((s) => s.iso === chosen.startsAt)) ? chosen : null;

  return (
    // Once the first thing is done this is a new page, so it starts at the top.
    <Page back key={data.first?.why ?? "times"}>
      <Words kind="title">{data.title}</Words>
      <Words>{data.about}</Words>
      {data.first?.why === "closed" ? (
        <Card>
          <Words>{data.first.words}</Words>
          <Button label="Message us" tone="plain" onPress={() => router.navigate("/messages")} />
        </Card>
      ) : data.first?.why === "contact" ? (
        <ContactForm label="Save and choose a time" saved={() => void refresh()} />
      ) : data.first?.why === "pay" ? (
        <Card>
          <Words>You have no prepaid sessions left. Buy a session first, then come back and choose your time.</Words>
          <Button label="Buy sessions" tone="gold" onPress={() => router.push("/buy")} />
        </Card>
      ) : (
        <>
          {data.note && <Words kind="small">{data.note}</Words>}
          {data.offerChat && (
            <Card>
              <Words kind="heading">Not sure yet?</Words>
              <Words>You can have a free {data.offerChat.minutes}-minute chat with a practitioner first.</Words>
              <TextButton label="Book a free chat instead" onPress={() => router.push({ pathname: "/book", params: { chat: "1" } })} />
            </Card>
          )}
          <TimePicker groups={data.groups} practitioners={data.practitioners} chosen={still} choose={setChosen} />
          {data.checkout ? (
            <Consultation checkout={data.checkout} chosen={still} busy={busy} message={message} go={(more) => void book("consultation", more)} />
          ) : (
            <Card>
              <Facts chosen={still} rows={data.intro ? [["Price", "Free"], ["Length", `${data.intro.minutes} minutes, online`]] : []} />
              {message && <Notice>{message}</Notice>}
              <Button label={data.intro ? "Book my free chat" : "Confirm this time"} tone="gold" busy={busy} disabled={!still} onPress={() => void book(data.intro ? "chat" : "session")} />
              {data.intro && <Words kind="small">No card needed. You can cancel or move it until it starts.</Words>}
            </Card>
          )}
        </>
      )}
    </Page>
  );
}

function Facts({ chosen, rows = [] }: { chosen: Chosen | null; rows?: [string, string][] }) {
  return (
    <View style={{ gap: 7 }}>
      {rows.map(([k, v]) => <Fact key={k} label={k}>{v}</Fact>)}
      <Fact label="When">{chosen ? `${chosen.when} (UK time)` : "Choose a time above"}</Fact>
      <Fact label="With">{chosen?.withWhom ?? "The first available practitioner"}</Fact>
    </View>
  );
}

const pounds = (pence: number) => (pence % 100 ? `£${(pence / 100).toFixed(2)}` : `£${pence / 100}`);

type Code = Answer & { code?: string; pricePence?: number; label?: string };

/** The first consultation is booked and paid for in one go, on Stripe's page. */
function Consultation({ checkout, chosen, busy, message, go }: { checkout: Checkout; chosen: Chosen | null; busy: boolean; message: string | null; go: (more: object) => void }) {
  const [terms, setTerms] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [heard, setHeard] = React.useState("");
  const [asking, setAsking] = React.useState(false);
  const checking = useSend<Code>();
  const applied = checking.answer?.status === "ok" && checking.answer.pricePence != null ? checking.answer : null;
  const price = applied?.pricePence ?? checkout.pricePence;
  const less = price < checkout.listPence ? (applied ? applied.label : checkout.discountLabel) : null;

  return (
    <Card style={{ gap: 14 }}>
      <Words kind="heading">{checkout.name}</Words>
      <Facts
        chosen={chosen}
        rows={[
          ["Price", `${price === 0 ? "Nothing to pay" : pounds(price)}${price < checkout.listPence ? ` (${less ? `${less}, ` : ""}usually ${pounds(checkout.listPence)})` : ""}`],
          ["Length", `${checkout.minutes} minutes, online`],
        ]}
      />
      {open ? (
        <View style={{ gap: 8 }}>
          <Field
            label="Discount code"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              checking.clear();
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={24}
          />
          <Button label="Apply" tone="plain" busy={checking.busy} disabled={!code.trim()} onPress={() => void checking.send("/api/mobile/v1/book/code", { code, planSlug: checkout.planSlug })} />
          {applied ? <Words kind="small">{applied.message}</Words> : <ErrorLine>{checking.message}</ErrorLine>}
        </View>
      ) : (
        checkout.pricePence > 0 && <TextButton label="Have a discount code?" onPress={() => setOpen(true)} />
      )}
      {asking ? (
        <Choice label="How did you hear about us? (optional)" options={checkout.heardVia.map(([value, label]) => ({ value, label }))} value={heard} set={(v) => setHeard(v === heard ? "" : v)} />
      ) : (
        <TextButton label="Tell us how you heard about us (optional)" onPress={() => setAsking(true)} />
      )}
      <Check label={`I accept the booking terms and the cancellation policy: to cancel or move this appointment free of charge, I'll give at least ${checkout.noticePeriod}' notice.`} on={terms} set={setTerms}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 20 }}>
          <TextButton label="Read the booking terms" onPress={() => openPage("/terms")} />
          <TextButton label="Read the cancellation policy" onPress={() => openPage("/payments")} />
        </View>
      </Check>
      {message && <Notice>{message}</Notice>}
      <Button label={price === 0 ? "Book with nothing to pay" : `Pay ${pounds(price)} securely`} tone="gold" busy={busy} disabled={!chosen} onPress={() => go({ bookingTerms: terms, code, heardVia: heard })} />
      <Words kind="small">
        {price === 0 ? "There is nothing to pay, so your consultation is booked straight away." : "You'll pay on Stripe's secure page; your card details never reach ThriveSphere. The time is held for you while you pay."}
      </Words>
    </Card>
  );
}
