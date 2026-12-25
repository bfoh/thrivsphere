import { registerGlobals } from "@livekit/react-native";
import { Montserrat_500Medium } from "@expo-google-fonts/montserrat/500Medium";
import { Montserrat_700Bold } from "@expo-google-fonts/montserrat/700Bold";
import { Montserrat_800ExtraBold } from "@expo-google-fonts/montserrat/800ExtraBold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { forgetFiles } from "@/lib/files";
import { MeProvider, useMe } from "@/lib/me";
import { useNoticeTaps } from "@/lib/notices";
import { SessionProvider, useSession } from "@/lib/session";
import { colour } from "@/lib/theme";
import { Lock } from "@/ui/Lock";

registerGlobals();
forgetFiles();
void SplashScreen.preventAutoHideAsync();

export default function Root() {
  const [loaded, failed] = useFonts({ Montserrat_500Medium, Montserrat_700Bold, Montserrat_800ExtraBold });
  // The phone's own letters will do if ours can't be read.
  if (!loaded && !failed) return null;
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <MeProvider>
          <StatusBar style="dark" />
          <Lock>
            <Screens />
          </Lock>
        </MeProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

/** How long a phone that can't reach Clerk waits before showing the way to urgent help. */
const PATIENCE_MS = 6000;

function Screens() {
  const { ready, signedIn } = useSession();
  const { me } = useMe();
  useNoticeTaps();
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setWaited(true), PATIENCE_MS);
    return () => clearTimeout(t);
  }, []);
  const show = ready || waited;
  React.useEffect(() => {
    if (show) void SplashScreen.hideAsync();
  }, [show]);
  if (!show) return null;

  const side = signedIn ? me?.side : undefined;
  // Straight to where they belong. Going by way of index loses the second step: a
  // redirect made while the guards are changing is dropped, and the screen stays empty.
  const out = ready && !signedIn;
  const place = out ? "(out)" : !signedIn ? "index" : side === "client" && me?.step !== "complete" ? "register" : side ? `(${side})` : "index";
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colour.warmWhite } }}>
      <Stack.Screen name="index" options={{ animation: "none" }} />
      <Stack.Protected guard={out} redirectTo={place}>
        <Stack.Screen name="(out)" options={{ animation: "none" }} />
      </Stack.Protected>
      <Stack.Protected guard={place === "register"} redirectTo={place}>
        <Stack.Screen name="register" options={{ animation: "none" }} />
      </Stack.Protected>
      <Stack.Protected guard={place === "(client)"} redirectTo={place}>
        <Stack.Screen name="(client)" options={{ animation: "none" }} />
      </Stack.Protected>
      <Stack.Protected guard={side === "staff"} redirectTo={place}>
        <Stack.Screen name="(staff)" options={{ animation: "none" }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn} redirectTo={place}>
        <Stack.Screen name="call/[id]" options={{ gestureEnabled: false, animation: "fade" }} />
      </Stack.Protected>
      <Stack.Protected guard={side === "client"} redirectTo={place}>
        <Stack.Screen name="close" />
      </Stack.Protected>
      <Stack.Screen name="help" options={{ presentation: "modal" }} />
    </Stack>
  );
}
