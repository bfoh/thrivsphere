import { router } from "expo-router";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colour } from "@/lib/theme";
import { HelpLines } from "@/ui/HelpLines";
import { Button } from "@/ui/kit";

export default function Help() {
  const inset = useSafeAreaInsets();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colour.warmWhite }} contentContainerStyle={{ padding: 20, paddingTop: Math.max(inset.top, 28), paddingBottom: inset.bottom + 24, gap: 18, width: "100%", maxWidth: 640, alignSelf: "center" }}>
      <HelpLines />
      <Button label="Close" tone="plain" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
    </ScrollView>
  );
}
