import { useLocalSearchParams } from "expo-router";
import * as React from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useLoad } from "@/lib/load";
import { useSend, type Answer } from "@/lib/send";
import { colour } from "@/lib/theme";
import { Check, Choice, openPage } from "@/ui/forms";
import { Button, Card, ErrorLine, Field, Notice, Page, TextButton, Waiting, Words } from "@/ui/kit";

type NameStyle = "initials" | "first_initial" | "anonymous";
type Rating = { stars: number; comment: string | null; status: string; nameStyle: NameStyle | null; line: string; help: string | null };
type Data = { what: string; when: string; editable: boolean; closed: string | null; names: Record<NameStyle, string>; maxLength: number; rating: Rating | null };
type Rated = Answer & { errors?: Record<string, string> };

const STARS = ["", "Poor", "Not great", "Okay", "Good", "Excellent"];
const STYLES: NameStyle[] = ["initials", "first_initial", "anonymous"];

export default function Rate() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const path = `/api/mobile/v1/appointments/${id}/rating`;
  const { data, error, refresh } = useLoad<Data>(path);
  const [thanks, setThanks] = React.useState<string | null>(null);
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  const { rating } = data;
  const onSite = rating?.status === "pending" || rating?.status === "published";
  return (
    <Page back>
      <Words kind="title">{rating ? "Your rating" : "Rate your session"}</Words>
      <Words>{data.what}, {data.when}</Words>
      {thanks && <Notice tone="calm">{thanks}</Notice>}
      {data.closed && <Card><Words>{data.closed}</Words></Card>}
      {rating && (
        <Card>
          <Words kind="label">{rating.stars} out of 5, {STARS[rating.stars].toLowerCase()}</Words>
          {rating.comment && <Words>{rating.comment}</Words>}
          <Words kind="small">{rating.line}</Words>
          {rating.help && !thanks && <Notice still tone="calm">{rating.help}</Notice>}
          {onSite && <Withdraw path={path} published={rating.status === "published"} done={(m) => {
            setThanks(m);
            void refresh();
          }} />}
        </Card>
      )}
      {data.editable && !thanks && <Stars path={path} data={data} done={(m) => {
        setThanks(m);
        void refresh();
      }} />}
    </Page>
  );
}

function Stars({ path, data, done }: { path: string; data: Data; done: (message: string) => void }) {
  const [stars, setStars] = React.useState(data.rating?.stars ?? 0);
  const [comment, setComment] = React.useState(data.rating?.comment ?? "");
  const [share, setShare] = React.useState(!!data.rating && data.rating.status !== "private" && data.rating.status !== "withdrawn");
  const [nameStyle, setNameStyle] = React.useState<string>(data.rating?.nameStyle ?? "initials");
  // Asked for every time, never carried over.
  const [consent, setConsent] = React.useState(false);
  const { send, busy, answer, message } = useSend<Rated>();
  const wrong = answer?.errors ?? {};
  const go = async () => {
    const r = await send(path, { stars: String(stars || ""), comment, share, ...(share ? { nameStyle, consent } : {}) });
    if (r.status === "ok") done(r.message ?? "Thank you.");
  };
  return (
    <Card style={{ gap: 18 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="How was your session?" style={{ gap: 8 }}>
        <Words kind="heading">{data.rating ? "Change your rating" : "How was your session?"}</Words>
        <View style={{ flexDirection: "row", marginLeft: -6 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} accessibilityRole="radio" accessibilityState={{ checked: stars === n }} accessibilityLabel={`${n} star${n === 1 ? "" : "s"}, ${STARS[n].toLowerCase()}`} onPress={() => setStars(n)} style={({ pressed }) => ({ padding: 6, transform: [{ scale: pressed ? 0.9 : 1 }] })}>
              <Svg width={40} height={40} viewBox="0 0 24 24">
                <Path d="M12 3.2l2.7 5.5 6 .9-4.35 4.25 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.6l6-.9z" fill={n <= stars ? colour.star : "none"} stroke={n <= stars ? colour.star : "#6d7d92"} strokeWidth={1.5} strokeLinejoin="round" />
              </Svg>
            </Pressable>
          ))}
        </View>
        <Words kind="label" accessibilityElementsHidden importantForAccessibility="no">{STARS[stars] || " "}</Words>
        <ErrorLine>{wrong.stars}</ErrorLine>
      </View>
      <Field label="Anything you'd like to tell us? (optional)" hint="Please don't include anyone's full name or contact details." multiline maxLength={data.maxLength} value={comment} onChangeText={setComment} error={wrong.comment} />
      <Check label="Share on our website" on={share} set={setShare}>
        <Words kind="small">Optional. If you leave this unticked, only our team sees your rating.</Words>
      </Check>
      {share && (
        <>
          <Choice label="How your name appears" options={STYLES.map((s) => ({ value: s, label: data.names[s] }))} value={nameStyle} set={setNameStyle} error={wrong.nameStyle} />
          <Check
            label="I agree to ThriveSphere publishing my star rating and comment on its website, with my name as chosen above, the kind of session and the month. I understand this shows I have used a wellbeing service, that the team reads it first, and that I can remove it at any time from my account."
            on={consent}
            set={setConsent}
            error={wrong.consent}
          >
            <TextButton label="Read the Review Policy" onPress={() => openPage("/review-policy")} />
          </Check>
        </>
      )}
      {message && !Object.keys(wrong).length && <Notice>{message}</Notice>}
      <Button label={share ? "Send for review" : "Send rating"} tone="gold" busy={busy} onPress={() => void go()} />
    </Card>
  );
}

/** Two steps, so it isn't done by accident. */
function Withdraw({ path, published, done }: { path: string; published: boolean; done: (message: string) => void }) {
  const [asking, setAsking] = React.useState(false);
  const { send, busy, message } = useSend();
  if (!asking) return <TextButton label={published ? "Remove it from the website" : "Don't put it on the website"} onPress={() => setAsking(true)} />;
  const go = async () => {
    const r = await send(path, { withdraw: true });
    if (r.status === "ok") done(r.message ?? "Removed.");
  };
  return (
    <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colour.line, paddingTop: 12 }}>
      <Words>{published ? "It stops showing straight away. Our team still sees your rating." : "It stays private to our team."}</Words>
      {message && <Notice>{message}</Notice>}
      <Button label="Yes, remove it" tone="danger" busy={busy} onPress={() => void go()} />
      <Button label="Keep it" tone="plain" disabled={busy} onPress={() => setAsking(false)} />
    </View>
  );
}
