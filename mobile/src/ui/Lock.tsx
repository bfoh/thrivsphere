import * as LocalAuthentication from "expo-local-authentication";
import * as ScreenCapture from "expo-screen-capture";
import * as React from "react";
import { AppState, BackHandler, Image, Keyboard, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { DEVICE } from "@/lib/device";
import { STAND_IN } from "@/lib/config";
import { callStarted, inCall, onCallEnd } from "@/lib/in-call";
import { useLeave } from "@/lib/leave";
import { proved, setProved } from "@/lib/proof";
import { useSession } from "@/lib/session";
import { colour } from "@/lib/theme";
import { HelpLines } from "./HelpLines";
import { Button, Notice, TextButton, Words } from "./kit";

/** Long enough to answer a text and come back, not to leave the phone on a table. */
const AWAY_MS = 60_000;

const Unlocked = React.createContext(true);
/** Whether what is on screen can be seen. Behind the cover nothing is read, and no call begins. */
export const useUnlocked = () => React.useContext(Unlocked);

/** A session on screen is never covered: locking it would cut people off mid-sentence. */
export function useKeepsOpen(active: boolean) {
  React.useEffect(() => {
    if (!active) return;
    return callStarted();
  }, [active]);
}

/**
 * Asks for a face, fingerprint or the phone's own code before showing anything
 * of a signed-in person's, and keeps it out of the list of open apps.
 *
 * A phone with no lock of its own has nothing to ask with, so it isn't asked.
 */
export function Lock({ children }: { children: React.ReactNode }) {
  const { ready, signedIn } = useSession();
  const [covered, setCovered] = React.useState(true);
  const [asking, setAsking] = React.useState(false);
  const busy = React.useRef(false);

  const ask = React.useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setAsking(true);
    try {
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (level === LocalAuthentication.SecurityLevel.NONE) return setCovered(false);
      const { success } = await LocalAuthentication.authenticateAsync({ promptMessage: "Open ThriveSphere", cancelLabel: "Not now" });
      if (success) setCovered(false);
    } catch {
      // Stays covered, with the button to try again.
    } finally {
      busy.current = false;
      setAsking(false);
    }
  }, []);

  React.useEffect(() => {
    if (__DEV__ && STAND_IN) return;
    // On Android this also stops screenshots, which is the only way to keep the app out of the list of open apps.
    void (Platform.OS === "ios" ? ScreenCapture.enableAppSwitcherProtectionAsync(0.9) : ScreenCapture.preventScreenCaptureAsync()).catch(() => {});
  }, []);

  // Covered from the moment someone is known to be signed in, unless they have only now typed their password.
  const [was, setWas] = React.useState(false);
  if (signedIn !== was) {
    setWas(signedIn);
    setCovered(!proved());
  }
  React.useEffect(() => {
    if (!ready) return;
    if (!signedIn) setProved(false);
    else if (!proved()) void Promise.resolve().then(ask);
  }, [ready, signedIn, ask]);

  React.useEffect(() => {
    let left: number | null = null;
    // Away for too long with a call on screen: covered as soon as that call is over.
    let owed = false;
    const cover = () => {
      owed = false;
      Keyboard.dismiss();
      setCovered(true);
      void ask();
    };
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") left = Date.now();
      if (s !== "active" || left === null) return;
      const away = Date.now() - left;
      left = null;
      if (!signedIn || away < AWAY_MS) return;
      if (inCall()) owed = true;
      else cover();
    });
    const ended = onCallEnd(() => {
      if (owed && signedIn) cover();
    });
    return () => {
      sub.remove();
      ended();
    };
  }, [signedIn, ask]);

  const shut = signedIn && covered;
  React.useEffect(() => {
    if (!shut) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      BackHandler.exitApp();
      return true;
    });
    return () => sub.remove();
  }, [shut]);

  // On an iPhone a document or web page is shown above the app's own screen, so the cover has to be above that.
  const cover = <Cover asking={asking} open={() => void ask()} />;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={shut} importantForAccessibility={shut ? "no-hide-descendants" : "auto"}>
        <Unlocked.Provider value={!shut}>{children}</Unlocked.Provider>
      </View>
      {shut && (Platform.OS === "ios" ? <FullWindowOverlay unstable_accessibilityContainerViewIsModal>{cover}</FullWindowOverlay> : cover)}
    </View>
  );
}

function Cover({ asking, open }: { asking: boolean; open: () => void }) {
  const { leave, busy, failed } = useLeave();
  // Who to call must never be behind a lock.
  const [help, setHelp] = React.useState(false);
  const inset = useSafeAreaInsets();
  return (
    <ScrollView accessibilityViewIsModal style={styles.cover} contentContainerStyle={[styles.inside, { paddingTop: inset.top + 24, paddingBottom: inset.bottom + 24 }]}>
      {help ? (
        <>
          <HelpLines />
          <Button label="Back" tone="plain" onPress={() => setHelp(false)} style={{ alignSelf: "stretch" }} />
        </>
      ) : (
        <>
          <Image source={require("../../assets/emblem.png")} style={{ width: 92, height: 92 }} accessible={false} />
          <Words kind="title" style={{ textAlign: "center" }}>ThriveSphere is locked</Words>
          <Words style={{ textAlign: "center" }}>Use your face, fingerprint or {DEVICE} code to open it.</Words>
          <Button label="Unlock" icon="lock" busy={asking} onPress={open} style={{ alignSelf: "stretch" }} />
          {failed && <Notice>{failed}</Notice>}
          <TextButton label="Sign out" disabled={busy} onPress={() => void leave()} style={{ alignSelf: "center" }} />
          <TextButton label="Urgent help" onPress={() => setHelp(true)} style={{ alignSelf: "center" }} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, backgroundColor: colour.warmWhite },
  inside: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 16, paddingHorizontal: 28 },
});
