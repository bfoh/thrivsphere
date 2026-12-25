import { Stack } from "expo-router";
import { colour } from "@/lib/theme";

export default function OutLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colour.warmWhite } }} />;
}
