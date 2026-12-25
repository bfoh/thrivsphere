import { Stack } from "expo-router";
import { colour } from "@/lib/theme";

/** The screen that signing out lands on. */
export const unstable_settings = { anchor: "welcome" };

export default function OutLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colour.warmWhite } }} />;
}
