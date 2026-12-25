import * as Apple from "expo-apple-authentication";
import * as React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { clerkWords } from "@/lib/clerk-words";
import { useSocial, type Came, type Which } from "@/lib/social";
import { colour } from "@/lib/theme";
import { Button, Card, Notice, Words } from "./kit";

const NAMES: Record<Which, string> = { google: "Google", apple: "Apple" };

/**
 * Google and Apple, above the email boxes. Nothing at all while neither is on.
 *
 * `joining` is the page for new accounts, where opening one is what they asked
 * for. Anywhere else someone we don't know is asked first.
 */
export function Social({ joining = false }: { joining?: boolean }) {
  const { which, go, make } = useSocial();
  const [busy, setBusy] = React.useState<Which | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [stranger, setStranger] = React.useState<Which | null>(null);
  if (which.length === 0) return null;

  const attempt = async (w: Which, work: () => Promise<Came>) => {
    if (busy) return;
    setBusy(w);
    setProblem(null);
    try {
      const came = await work();
      if (came !== "nobody") return;
      if (joining) await make();
      else setStranger(w);
    } catch (err) {
      setProblem(clerkWords(err));
    } finally {
      setBusy(null);
    }
  };

  if (stranger)
    return (
      <Card style={{ gap: 14 }}>
        <Words kind="heading">We don't know that {NAMES[stranger]} account</Words>
        <Words>If you already use ThriveSphere, your account is probably under a different email address. Go back and sign in with that one.</Words>
        {problem && <Notice>{problem}</Notice>}
        <Button label="Go back" disabled={!!busy} onPress={() => { setStranger(null); setProblem(null); }} />
        <Button label="I'm new, create an account" tone="plain" busy={!!busy} onPress={() => void attempt(stranger, make)} />
      </Card>
    );

  return (
    <View style={{ gap: 12 }}>
      {which.map((w) =>
        w === "apple" ? (
          <Apple.AppleAuthenticationButton
            key={w}
            buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={Apple.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={26}
            style={{ height: 52, opacity: busy ? 0.55 : 1 }}
            onPress={() => void attempt("apple", () => go("apple"))}
          />
        ) : (
          <Google key={w} busy={busy === "google"} off={!!busy} onPress={() => void attempt("google", () => go("google"))} />
        )
      )}
      {problem && <Notice>{problem}</Notice>}
      <Words kind="small">{which.map((w) => NAMES[w]).join(" or ")} will know that you use ThriveSphere. If you'd rather they didn't, use your email.</Words>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 4 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: colour.line }} />
        <Words kind="small">or use your email</Words>
        <View style={{ flex: 1, height: 1, backgroundColor: colour.line }} />
      </View>
    </View>
  );
}

/** Google's rules: its own four colours, on white, with these words. */
function Google({ busy, off, onPress }: { busy: boolean; off: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 52, borderRadius: 26, borderWidth: 1, borderColor: colour.edge, backgroundColor: colour.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 20, paddingVertical: 10, opacity: pressed || off ? 0.55 : 1 })}
    >
      {busy ? <ActivityIndicator color={colour.navy} /> : (
        <Svg width={20} height={20} viewBox="0 0 48 48">
          <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </Svg>
      )}
      <Text maxFontSizeMultiplier={2} style={{ fontFamily: "Montserrat_700Bold", fontSize: 16, color: colour.navy, flexShrink: 1 }}>Continue with Google</Text>
    </Pressable>
  );
}
