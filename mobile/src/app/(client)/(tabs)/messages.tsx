import * as React from "react";
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { colour, font } from "@/lib/theme";
import { Icon } from "@/ui/Icon";
import { HelpButton, Notice, Waiting, Words } from "@/ui/kit";

type Message = { id: string; body: string; sentAt: string; fromMe: boolean; read: boolean };

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Messages() {
  const { data, error, refresh, refreshing } = useLoad<{ messages: Message[] }>("/api/mobile/v1/messages");
  const [text, setText] = React.useState("");
  const { send, busy, message } = useSend();
  const list = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const inset = useSafeAreaInsets();
  const ready = text.trim() !== "" && !busy;

  const go = async () => {
    const r = await send("/api/mobile/v1/messages", { body: text.trim() });
    if (r.status !== "ok") return;
    setText("");
    await refresh();
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colour.warmWhite, paddingTop: inset.top }}>
      <View style={{ minHeight: 52, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Words kind="title" style={{ fontSize: 22 }}>Messages</Words>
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
        <Words kind="small">A private way to reach us between sessions. Messages are not monitored around the clock, so please use Urgent help if you need help now.</Words>
        {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice>{error.message} This may be out of date.</Notice>}
        {data?.messages.length === 0 && <Words style={{ textAlign: "center", paddingVertical: 40 }}>No messages yet. Write whenever you like.</Words>}
        {data?.messages.map((m) => (
          <View key={m.id} accessible accessibilityLabel={`${m.fromMe ? "You" : "ThriveSphere"}, ${when(m.sentAt)}. ${m.body}`} style={{ alignSelf: m.fromMe ? "flex-end" : "flex-start", maxWidth: "86%", gap: 3 }}>
            <View style={{ borderRadius: 18, paddingHorizontal: 15, paddingVertical: 11, backgroundColor: m.fromMe ? colour.navy : colour.white, borderWidth: m.fromMe ? 0 : 1, borderColor: colour.line }}>
              <Words selectable style={m.fromMe && { color: colour.white }}>{m.body}</Words>
            </View>
            <Words kind="small" style={{ fontSize: 12, textAlign: m.fromMe ? "right" : "left" }}>{when(m.sentAt)}{m.fromMe && m.read ? " · Read" : ""}</Words>
          </View>
        ))}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: colour.line, backgroundColor: colour.white, padding: 10, gap: 8 }}>
        {message && <Notice>{message}</Notice>}
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
          <TextInput
            accessibilityLabel="Your message"
            placeholder="Write to your practitioner…"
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
