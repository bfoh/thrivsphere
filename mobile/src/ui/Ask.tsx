import * as React from "react";
import { View } from "react-native";
import { useSend } from "@/lib/send";
import { colour } from "@/lib/theme";
import { Button, Notice, Words } from "./kit";

export type Question = { ask: string; yes: string; no?: string; danger?: boolean; body: object };

/** The second of two steps, for what can't be taken back: says what will happen, then does it. */
export function Ask({ path, question, done, stop }: { path: string; question: Question; done: (message: string) => void; stop: () => void }) {
  const { send, busy, message } = useSend();
  const go = async () => {
    const r = await send(path, question.body);
    if (r.status === "ok") done(r.message ?? "Done.");
  };
  return (
    <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: colour.line, paddingTop: 12 }}>
      <Words accessibilityLiveRegion="polite">{question.ask}</Words>
      {message && <Notice>{message}</Notice>}
      <Button label={question.yes} tone={question.danger ? "danger" : "navy"} busy={busy} onPress={() => void go()} />
      <Button label={question.no ?? "Go back"} tone="plain" disabled={busy} onPress={stop} />
    </View>
  );
}
