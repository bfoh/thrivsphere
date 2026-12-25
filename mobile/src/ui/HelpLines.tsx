import { Linking, Pressable, View } from "react-native";
import { ABROAD, HELP_LINES, NOT_CRISIS } from "@/lib/help";
import { colour } from "@/lib/theme";
import { Icon } from "./Icon";
import { Words } from "./kit";

/** Who to call right now. Needs no signal to our server and nobody signed in. */
export function HelpLines() {
  return (
    <View style={{ gap: 14, alignSelf: "stretch" }}>
      <Words kind="title">If you need help right now</Words>
      <Words>{NOT_CRISIS} These are here for you:</Words>
      {HELP_LINES.map((h) => {
        const strong = !!h.urgent;
        return (
          <Pressable
            key={h.name}
            accessibilityRole="button"
            accessibilityLabel={`${h.name}, ${h.number}. ${h.note}`}
            accessibilityHint={h.dial.startsWith("sms") ? "Opens a text message" : "Opens your phone to call"}
            onPress={() => void Linking.openURL(h.dial).catch(() => {})}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: strong ? colour.navy : colour.line, backgroundColor: strong ? colour.navy : colour.white, opacity: pressed ? 0.75 : 1 })}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Words kind="label" style={strong && { color: colour.white }}>{h.name}</Words>
              <Words style={{ fontFamily: "Montserrat_800ExtraBold", fontSize: 20, lineHeight: 28, color: strong ? colour.goldLight : colour.navy }}>{h.number}</Words>
              <Words kind="small" style={strong && { color: "#dbe5f2" }}>{h.note}</Words>
            </View>
            <Icon name={h.dial.startsWith("sms") ? "message" : "phone"} color={strong ? colour.goldLight : colour.link} />
          </Pressable>
        );
      })}
      <Words kind="small">{ABROAD}</Words>
    </View>
  );
}
