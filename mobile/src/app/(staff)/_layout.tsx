import { Stack } from "expo-router";
import { colour } from "@/lib/theme";

export const unstable_settings = { anchor: "(tabs)" };

export default function StaffLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colour.warmWhite } }} />;
}
