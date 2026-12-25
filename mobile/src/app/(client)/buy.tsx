import { router } from "expo-router";
import * as React from "react";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { pay } from "@/lib/pay";
import { useSend, type Answer } from "@/lib/send";
import { colour, font } from "@/lib/theme";
import { Button, Card, Field, Live, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type Plan = { slug: string; name: string; blurb: string | null; sessions: number; months: number | null; featured: boolean; price: string; was: string | null; because: string | null; free: boolean; code: string | null };
type Data = { closed: string | null; codeMessage: { ok: boolean; text: string } | null; plans: Plan[] };

export default function Buy() {
  const [code, setCode] = React.useState("");
  const [applied, setApplied] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [buying, setBuying] = React.useState<string | null>(null);
  const { data, error, refresh } = useLoad<Data>(`/api/mobile/v1/plans${applied ? `?code=${encodeURIComponent(applied)}` : ""}`);
  const { send, busy, message, answer } = useSend<Answer & { url?: string }>();

  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  if (answer?.status === "ok")
    return (
      <Page back>
        <Words kind="title">Sessions added</Words>
        <Notice tone="calm">{answer.message}</Notice>
        <Button label="Book a session" tone="gold" onPress={() => router.replace("/book")} />
      </Page>
    );

  const buy = async (p: Plan) => {
    setBuying(p.slug);
    const r = await send("/api/mobile/v1/plans", { planSlug: p.slug, code: p.code ?? "" });
    if (r.status === "pay" && r.url) await pay(r.url, false);
  };
  return (
    <Page back>
      <Words kind="title">Buy sessions</Words>
      {data.closed ? (
        <Card>
          <Words>{data.closed}</Words>
          <Button label="Book" tone="plain" onPress={() => router.push("/book")} />
        </Card>
      ) : (
        <>
          <Words>You'll pay on Stripe's secure page; your card details never reach ThriveSphere.</Words>
          {message && <Notice>{message}</Notice>}
          {data.plans.map((p) => (
            <Card key={p.slug} style={p.featured && { borderColor: colour.gold, borderWidth: 2 }}>
              <Words kind="heading">{p.name}</Words>
              {p.blurb && <Words>{p.blurb}</Words>}
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 10 }}>
                <Words style={{ fontFamily: font.title, fontSize: 26, lineHeight: 34, color: colour.navy }}>{p.free ? "Nothing to pay" : p.price}</Words>
                {p.was && <Words kind="small">{p.because ? `${p.because}, usually ` : "usually "}{p.was}</Words>}
              </View>
              <Words kind="small">{p.sessions === 1 ? "One session" : `${p.sessions} sessions`}{p.months ? `, to use within ${p.months} months` : ""}</Words>
              <Button label={p.free ? "Add to my account" : "Buy"} name={p.free ? `Add to my account, ${p.name}` : `Buy ${p.name}`} tone={p.featured ? "gold" : "navy"} busy={busy && buying === p.slug} disabled={busy && buying !== p.slug} onPress={() => void buy(p)} />
            </Card>
          ))}
          {open || applied ? (
            <Card>
              <Field label="Discount code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={24} />
              <Button label="Apply" tone="plain" disabled={!code.trim()} onPress={() => setApplied(code.trim())} />
              {data.codeMessage && <Live kind="small" style={!data.codeMessage.ok && { color: colour.danger }}>{data.codeMessage.text}</Live>}
            </Card>
          ) : (
            <TextButton label="Have a discount code?" onPress={() => setOpen(true)} />
          )}
          <Words kind="small">If cost is a barrier, please message us. Concessionary places may be available.</Words>
        </>
      )}
    </Page>
  );
}
