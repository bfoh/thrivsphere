import { router, useLocalSearchParams } from "expo-router";
import * as Linking from "expo-linking";
import { View } from "react-native";
import { useLoad } from "@/lib/load";
import { colour } from "@/lib/theme";
import { Fact, Row, openPage } from "@/ui/forms";
import { Button, Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Person = {
  name: string;
  status: string;
  closed: boolean;
  flagged: string | null;
  concerns: number;
  outcome: string;
  next: string;
  sessionsLeft: number;
  pronouns: string | null;
  email: string;
  phone: string | null;
  safeByPhone: boolean;
  contactNotes: string | null;
  emergency: { hidden: true } | { answer: string } | { phone: string | null; facts: [string, string][]; limits: string };
};

const call = (phone: string) => void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`);

export default function StaffPerson() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: c, error, refresh } = useLoad<Person>(`/api/mobile/v1/staff/clients/${encodeURIComponent(id)}`);
  if (!c) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  const e = c.emergency;
  return (
    <Page back>
      {/* First, above the name, as on the website: it is needed before the session starts. */}
      {(c.flagged || c.concerns > 0) && (
        <View accessibilityRole="alert" style={{ borderWidth: 2, borderColor: colour.danger, backgroundColor: colour.dangerWash, borderRadius: 14, padding: 16, gap: 4 }}>
          <Words kind="heading" style={{ color: colour.danger }}>{c.flagged ? "Safeguarding flag" : `${c.concerns} open safeguarding ${c.concerns === 1 ? "concern" : "concerns"}`}</Words>
          <Words>{c.flagged ? `Raised ${c.flagged}. ` : ""}Read the record on the website before the session.</Words>
          <Row label="Open the safeguarding record" outside press={() => openPage(`/admin/clients/${id}#safeguarding`)} />
        </View>
      )}
      <View>
        <Words kind="title">{c.name}</Words>
        <Words kind="small">{[c.status, c.pronouns].filter(Boolean).join(" · ")}</Words>
      </View>
      {error && <Notice still>{error.message} This may be out of date.</Notice>}
      <Card>
        <Fact label="Next">{c.next}</Fact>
        <Fact label="Outcome">{c.outcome}</Fact>
        <Fact label="Sessions">{`${c.sessionsLeft} left in active packages`}</Fact>
      </Card>
      {c.closed && <Notice>They have closed their account. Their record is kept, but we no longer email them and they can&apos;t read messages here.</Notice>}
      {!c.closed && <Button label="Message them" icon="message" onPress={() => router.push({ pathname: "/talk/[id]", params: { id } })} />}
      <Card>
        <Words kind="heading">How to reach them</Words>
        {!c.safeByPhone && <Notice>Not safe to call or leave a voicemail.</Notice>}
        {c.contactNotes && <Words>{c.contactNotes}</Words>}
        <Fact label="Email">{c.email}</Fact>
        <Fact label="Phone">{c.phone ?? "Not given"}</Fact>
        {c.phone && c.safeByPhone && <Button label="Call them" icon="phone" tone="plain" onPress={() => call(c.phone!)} />}
      </Card>
      <Card>
        <Words kind="heading">Emergency Contact / Next of Kin</Words>
        {"hidden" in e ? (
          <Words kind="small">Only the Safeguarding Lead, the Deputy Safeguarding Lead and this client&apos;s practitioners can see this.</Words>
        ) : "answer" in e ? (
          <Words>{e.answer}</Words>
        ) : (
          <>
            {e.facts.map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}
            {e.phone && <Fact label="Phone">{e.phone}</Fact>}
            <Words kind="small">{e.limits}</Words>
            {e.phone && <Button label="Call the emergency contact" icon="phone" tone="plain" onPress={() => call(e.phone!)} />}
          </>
        )}
      </Card>
      <Card style={{ paddingVertical: 8 }}>
        <Row icon="file" label="Open the full record" note="Notes, worksheets, documents and everything else" outside press={() => openPage(`/admin/clients/${id}`)} />
      </Card>
      <Words kind="small">Opening this page is logged.</Words>
    </Page>
  );
}
