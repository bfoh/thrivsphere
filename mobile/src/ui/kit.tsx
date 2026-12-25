import { router } from "expo-router";
import * as React from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiError } from "@/lib/api";
import { colour, font, round, space } from "@/lib/theme";
import { Icon, type IconName } from "./Icon";

type Kind = "title" | "heading" | "body" | "small" | "label";
const KINDS = StyleSheet.create({
  title: { fontFamily: font.title, fontSize: 27, lineHeight: 34, color: colour.navy, letterSpacing: -0.4 },
  heading: { fontFamily: font.strong, fontSize: 17, lineHeight: 24, color: colour.navy },
  body: { fontFamily: font.body, fontSize: 15.5, lineHeight: 23.5, color: colour.ink },
  small: { fontFamily: font.body, fontSize: 13.5, lineHeight: 20, color: colour.navySoft },
  label: { fontFamily: font.strong, fontSize: 14, lineHeight: 20, color: colour.navy },
});

/** All the app's words. They grow with the phone's own text size setting. */
export function Words({ kind = "body", style, ...rest }: TextProps & { kind?: Kind }) {
  return <Text accessibilityRole={kind === "title" || kind === "heading" ? "header" : undefined} maxFontSizeMultiplier={2} {...rest} style={[KINDS[kind], style]} />;
}

const TONES = {
  gold: { back: colour.gold, press: "#c39f2c", text: colour.navy, border: undefined },
  navy: { back: colour.navy, press: "#16294a", text: colour.white, border: undefined },
  plain: { back: colour.white, press: colour.tealWash, text: colour.navy, border: "rgba(31,58,95,0.24)" },
  danger: { back: colour.danger, press: "#86191e", text: colour.white, border: undefined },
} as const;

export function Button({ label, onPress, tone = "navy", icon, busy = false, disabled = false, hint, style }: {
  label: string;
  onPress: () => void;
  tone?: keyof typeof TONES;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = TONES[tone];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [kit.button, { backgroundColor: pressed ? t.press : t.back }, t.border ? { borderWidth: 1, borderColor: t.border } : null, disabled && !busy && { opacity: 0.45 }, pressed && { transform: [{ scale: 0.98 }] }, style]}
    >
      {busy ? <ActivityIndicator color={t.text} /> : icon ? <Icon name={icon} size={20} color={t.text} /> : null}
      <Text maxFontSizeMultiplier={1.6} style={[kit.buttonText, { color: t.text }]}>{label}</Text>
    </Pressable>
  );
}

export function TextButton({ label, onPress, disabled, style }: { label: string; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} hitSlop={6} style={({ pressed }) => [kit.textButton, (pressed || disabled) && { opacity: 0.55 }, style]}>
      <Text maxFontSizeMultiplier={1.8} style={[KINDS.label, { color: colour.link }]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[kit.card, style]}>{children}</View>;
}

/** On every screen, signed in or not. */
export function HelpButton({ light = false }: { light?: boolean }) {
  const c = light ? colour.white : colour.navy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Urgent help" accessibilityHint="Shows who to call right now" onPress={() => router.push("/help")} hitSlop={8} style={({ pressed }) => [kit.help, light && { borderColor: "rgba(255,255,255,0.4)", backgroundColor: "transparent" }, pressed && { opacity: 0.6 }]}>
      <Icon name="life" size={17} color={c} />
      <Text maxFontSizeMultiplier={1.4} style={[KINDS.label, { fontSize: 13, color: c }]}>Urgent help</Text>
    </Pressable>
  );
}

export function BackButton() {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} hitSlop={10} style={({ pressed }) => [kit.back, pressed && { opacity: 0.5 }]}>
      <Icon name="back" color={colour.navy} />
    </Pressable>
  );
}

/** A page that scrolls, kept clear of the notch and the home bar. */
export function Page({ children, top, back = false, tabs = false, refresh }: {
  children: React.ReactNode;
  top?: React.ReactNode;
  back?: boolean;
  /** There is a tab bar below, which keeps clear of the home bar itself. */
  tabs?: boolean;
  refresh?: { on: boolean; go: () => void };
}) {
  const inset = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colour.warmWhite, paddingTop: inset.top }}>
      <View style={kit.bar}>
        {back ? (
          <BackButton />
        ) : (top ?? <View />)}
        <HelpButton />
      </View>
      {/* iPhones make room for the keyboard with the line below that says so. Android needs the page made shorter. */}
      <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === "android"} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: space.page, paddingTop: 10, paddingBottom: 32 + (tabs ? 0 : inset.bottom), gap: space.gap, width: "100%", maxWidth: 640, alignSelf: "center" }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          refreshControl={refresh && <RefreshControl refreshing={refresh.on} onRefresh={refresh.go} tintColor={colour.tealDeep} colors={[colour.tealDeep]} />}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

export function Field({ label, error, hint, style, ...rest }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  const [focused, setFocused] = React.useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Words kind="label">{label}</Words>
      {hint ? <Words kind="small">{hint}</Words> : null}
      <TextInput
        accessibilityLabel={[label, hint, error].filter(Boolean).join(". ")}
        textAlignVertical={rest.multiline ? "top" : undefined}
        placeholderTextColor="#6d7d92"
        maxFontSizeMultiplier={1.8}
        {...rest}
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          rest.onBlur?.(e);
        }}
        style={[kit.field, rest.multiline && { minHeight: 110 }, focused && { borderColor: colour.tealDeep, borderWidth: 2, paddingHorizontal: 14 }, error ? { borderColor: colour.danger } : null, style]}
      />
      {error ? <Words kind="small" accessibilityLiveRegion="polite" style={{ color: colour.danger }}>{error}</Words> : null}
    </View>
  );
}

export function Notice({ children, tone = "danger" }: { children: React.ReactNode; tone?: "danger" | "calm" }) {
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[kit.notice, { backgroundColor: tone === "danger" ? colour.dangerWash : colour.tealWash }]}>
      <Words style={{ color: tone === "danger" ? colour.danger : colour.navy }}>{children}</Words>
    </View>
  );
}

/** Shown until the first answer arrives: nothing yet, then a spinner, or what went wrong. */
export function Waiting({ error, again }: { error: ApiError | null; again: () => void }) {
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    // Most answers beat this, and a spinner that flashes by only makes it feel slower.
    const t = setTimeout(() => setSlow(true), 350);
    return () => clearTimeout(t);
  }, []);
  if (error)
    return (
      <View style={{ gap: 14 }}>
        <Notice>{error.message}</Notice>
        <Button label="Try again" tone="plain" onPress={again} />
      </View>
    );
  return <View style={{ paddingVertical: 60 }}>{slow && <ActivityIndicator accessibilityLabel="Loading" color={colour.tealDeep} size="large" />}</View>;
}

const kit = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 26, paddingHorizontal: 22, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  buttonText: { fontFamily: font.strong, fontSize: 16, textAlign: "center", flexShrink: 1 },
  textButton: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  card: { backgroundColor: colour.white, borderRadius: round.card, borderWidth: 1, borderColor: colour.line, padding: 18, gap: 10 },
  bar: { minHeight: 52, paddingHorizontal: space.page, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  back: { width: 44, height: 44, marginLeft: -12, alignItems: "center", justifyContent: "center" },
  help: { minHeight: 36, paddingHorizontal: 13, borderRadius: 18, borderWidth: 1, borderColor: "rgba(31,58,95,0.2)", backgroundColor: colour.white, flexDirection: "row", alignItems: "center", gap: 7 },
  field: { minHeight: 52, borderRadius: round.field, borderWidth: 1, borderColor: "rgba(31,58,95,0.45)", backgroundColor: colour.white, paddingHorizontal: 15, paddingVertical: 12, fontFamily: font.body, fontSize: 16, color: colour.ink },
  notice: { borderRadius: round.field, padding: 15 },
});
