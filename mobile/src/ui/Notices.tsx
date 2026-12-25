import { Switch, View } from "react-native";
import { DEVICE } from "@/lib/device";
import { useNotices } from "@/lib/notices";
import { colour } from "@/lib/theme";
import { Button, Card, Notice, TextButton, Words } from "./kit";

const PLAIN = `They only ever say “You have a new message” or “You have a session soon”. Never a name, and never what it's about. They do show the name ThriveSphere, so leave them off if someone else might see your ${DEVICE}.`;

/** The switch, on both sides' account screen. */
export function NoticeSwitch() {
  const { state, busy, failed, set } = useNotices();
  if (state === "asking") return null;
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Words kind="heading" style={{ flex: 1 }}>{`Notifications on this ${DEVICE}`}</Words>
        <Switch accessibilityLabel={`Notifications on this ${DEVICE}`} value={state === "on"} disabled={busy || state === "blocked"} onValueChange={(v) => void set(v)} trackColor={{ true: colour.tealDeep, false: "#7c8a9c" }} thumbColor={colour.white} />
      </View>
      {failed && <Notice>{failed}</Notice>}
      <Words kind="small">{PLAIN}</Words>
      {state === "blocked" && <Button label={`Allow them in your ${DEVICE}'s settings`} tone="plain" onPress={() => void set(true)} />}
    </Card>
  );
}

/** Offered once, on the first screen. The phone's own question comes only after a yes here. */
export function NoticeOffer() {
  const { state, offer, busy, failed, set, notNow } = useNotices();
  if (!offer || state !== "off") return null;
  return (
    <Card>
      <Words kind="heading">Would you like notifications?</Words>
      <Words>{PLAIN}</Words>
      {failed && <Notice>{failed}</Notice>}
      <Button label="Turn on" busy={busy} onPress={() => void set(true)} />
      <TextButton label="Not now" disabled={busy} onPress={notNow} style={{ alignSelf: "center" }} />
      <Words kind="small">You can change this at any time in your account.</Words>
    </Card>
  );
}
