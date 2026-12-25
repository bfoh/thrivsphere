import * as React from "react";
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLoad } from "@/lib/load";
import { useOnMessage } from "@/lib/notices";
import { useSend } from "@/lib/send";
import { colour, font } from "@/lib/theme";
import { Icon } from "./Icon";
import { BackButton, HelpButton, Notice, Waiting, Words } from "./kit";

type Message = { id: string; body: string; sentAt: string; fromMe: boolean; colleague?: string | null; read: boolean };

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A conversation between a client and the team, the same from either side. */
export function Thread({ path, title, intro, none, placeholder, back = false }: { path: string; title?: string; intro: string; none: string; placeholder: string; back?: boolean }) {
  const { data, error, refresh, refreshing } = useLoad<{ name?: string; messages: Message[] }>(path);
  const them = data?.name ?? "ThriveSphere";
  const [text, setText] = React.useState("");
  const { send, busy, message } = useSend();
  const list = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const inset = useSafeAreaInsets();
  // A message that arrives while they are reading appears by itself.
  useOnMessage(refresh);
  const ready = text.trim() !== "" && !busy;

  const go = async () => {
    const r = await send(path, { body: text.trim() });
    if (r.status !== "ok") return;
    setText("");
    await refresh();
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colour.warmWhite, paddingTop: inset.top }}>
      <View style={{ minHeight: 52, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
          {back && <BackButton />}
          <Words kind="title" style={{ fontSize: 22, flex: 1 }} numberOfLines={1}>{title ?? data?.name ?? ""}</Words>
        </View>
        <HelpButton />
      </View>
      <ScrollView
        ref={list}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        onLayout={() => list.current?.scrollToEnd({ animated: false })}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colour.tealDeep} colors={[colour.tealDeep]} />}
      >
        <Words kind="small">{intro}</Words>
        {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice>{error.message} This may be out of date.</Notice>}
        {data?.messages.length === 0 && <Words style={{ textAlign: "center", paddingVertical: 40 }}>{none}</Words>}
        {data?.messages.map((m) => {
          // A colleague's words sit on the team's side, under their name.
          const ours = m.fromMe || !!m.colleague;
          return (
            <View key={m.id} accessible accessibilityLabel={`${m.fromMe ? "You" : (m.colleague ?? them)}, ${when(m.sentAt)}. ${m.body}`} style={{ alignSelf: ours ? "flex-end" : "flex-start", maxWidth: "86%", gap: 3 }}>
              <View style={{ borderRadius: 18, paddingHorizontal: 15, paddingVertical: 11, backgroundColor: m.fromMe ? colour.navy : m.colleague ? colour.tealWash : colour.white, borderWidth: ours ? 0 : 1, borderColor: colour.line }}>
                <Words selectable style={m.fromMe && { color: colour.white }}>{m.body}</Words>
              </View>
              <Words kind="small" style={{ fontSize: 12, textAlign: ours ? "right" : "left" }}>{m.colleague ? `${m.colleague} · ` : ""}{when(m.sentAt)}{m.fromMe && m.read ? " · Read" : ""}</Words>
            </View>
          );
        })}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: colour.line, backgroundColor: colour.white, padding: 10, paddingBottom: 10 + (back ? inset.bottom : 0), gap: 8 }}>
        {message && <Notice>{message}</Notice>}
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
          <TextInput
            accessibilityLabel="Your message"
            placeholder={placeholder}
            placeholderTextColor="#6d7d92"
            value={text}
            onChangeText={setText}
            multiline
            maxLength={5000}
            maxFontSizeMultiplier={1.8}
            style={{ flex: 1, minHeight: 48, maxHeight: 140, borderRadius: 24, borderWidth: 1, borderColor: "rgba(31,58,95,0.45)", paddingHorizontal: 17, paddingVertical: 12, fontFamily: font.body, fontSize: 16, color: colour.ink }}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !ready, busy }} disabled={!ready} onPress={() => void go()} style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colour.gold, opacity: !ready ? 0.45 : pressed ? 0.7 : 1 })}>
            <Icon name="send" color={colour.navy} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
