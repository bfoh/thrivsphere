import { Stack } from "expo-router";
import { colour } from "@/lib/theme";

/** The tabs stay underneath, so a link into one screen still has somewhere to go back to. */
export const unstable_settings = { anchor: "(tabs)" };

export default function ClientLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colour.warmWhite } }}>
      <Stack.Screen name="(tabs)" />
      {/* Reached twice, by Stripe's link and by the app: one screen, not two. */}
      <Stack.Screen name="payment" dangerouslySingular options={{ gestureEnabled: false }} />
    </Stack>
  );
}
