import { View } from "react-native";
import { colour } from "@/lib/theme";
import { Words } from "./kit";

const BACK = { calm: colour.tealWash, look: colour.goldWash, danger: colour.dangerWash } as const;

/** A short label on a coloured ground. The words carry the meaning, never the colour alone. */
export function Tag({ children, tone = "calm" }: { children: string; tone?: keyof typeof BACK }) {
  return (
    <View style={{ backgroundColor: BACK[tone], borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3, alignSelf: "flex-start" }}>
      <Words kind="small" style={{ color: tone === "danger" ? colour.danger : colour.navy }}>{children}</Words>
    </View>
  );
}
