import * as React from "react";
import { Linking, Pressable, View } from "react-native";
import { ABROAD, HELP_LINES, NOT_CRISIS, type HelpLine } from "@/lib/help";
import { colour } from "@/lib/theme";
import { Icon } from "./Icon";
import { Notice, Words } from "./kit";

/** Who to call right now. Needs no signal to our server and nobody signed in. */
export function HelpLines() {
  return (
    <View style={{ gap: 14, alignSelf: "stretch" }}>
      <Words kind="title">If you need help right now</Words>
      <Words>{NOT_CRISIS} These are here for you:</Words>
      {HELP_LINES.map((h) => <Line key={h.name} {...h} />)}
      <Words kind="small">{ABROAD}</Words>
    </View>
  );
}

/** At the foot of a page that says the numbers are there, as the website's worksheets do. */
export function HelpNow() {
  return (
    <View style={{ gap: 12 }}>
      <Words kind="heading">If you need help right now</Words>
      <Words kind="small">{NOT_CRISIS}</Words>
      {HELP_LINES.slice(0, 4).map((h) => <Line key={h.name} {...h} />)}
    </View>
  );
}

function Line(h: HelpLine) {
  const strong = !!h.urgent;
  const text = h.dial.startsWith("sms");
  // A tablet, or a phone with no SIM, may have nothing to call with.
  const [cannot, setCannot] = React.useState(false);
  return (
    <>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${h.name}, ${h.number}. ${h.note}`}
      accessibilityHint={text ? "Opens a text message" : "Opens your phone to call"}
      onPress={() => void Linking.openURL(h.dial).then(() => setCannot(false), () => setCannot(true))}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: strong ? colour.navy : colour.line, backgroundColor: strong ? colour.navy : colour.white, opacity: pressed ? 0.75 : 1 })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Words kind="label" style={strong && { color: colour.white }}>{h.name}</Words>
        <Words style={{ fontFamily: "Montserrat_800ExtraBold", fontSize: 20, lineHeight: 28, color: strong ? colour.goldLight : colour.navy }}>{h.number}</Words>
        <Words kind="small" style={strong && { color: "#dbe5f2" }}>{h.note}</Words>
      </View>
      <Icon name={text ? "message" : "phone"} color={strong ? colour.goldLight : colour.link} />
    </Pressable>
    {cannot && <Notice>{`This device can't ${text ? "send texts" : "make calls"}. ${text ? "Text" : "Call"} ${h.number} from a phone.`}</Notice>}
    </>
  );
}
