import * as React from "react";
import { View } from "react-native";
import { useSend } from "@/lib/send";
import { Check, Choice } from "./forms";
import { Button, Field, Notice, Words } from "./kit";

export type Room = { words: string | null; provider: string; saved: boolean; choices: { value: string; label: string }[] };

/** Where a session is held, or all of someone's sessions. A saved link is never shown here, only replaced. */
export function RoomForm({ path, room, extra, booked = false, done }: { path: string; room: Room; extra?: object; booked?: boolean; done: (message: string) => void }) {
  const [provider, setProvider] = React.useState(room.provider);
  const [link, setLink] = React.useState("");
  const [remove, setRemove] = React.useState(false);
  const [move, setMove] = React.useState(false);
  const { send, busy, message } = useSend();
  const own = provider === "thrivmeet";
  const go = async () => {
    const r = await send(path, { ...extra, what: "room", provider, meetingLink: link.trim(), removeLink: remove, moveBooked: move });
    if (r.status === "ok") done(r.message ?? "Saved.");
  };
  return (
    <View style={{ gap: 14 }}>
      <Choice label="Where" options={room.choices} value={provider} set={setProvider} />
      <Field
        label={own ? "Backup room link (optional)" : "Joining link"}
        hint={room.saved ? "A link is saved. Paste a new one to replace it." : undefined}
        placeholder="https://"
        value={link}
        onChangeText={setLink}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      {room.saved && !link && <Check label="Remove the saved link" on={remove} set={setRemove} />}
      {booked && <Check label="Change sessions already booked too, except any given their own link" on={move} set={setMove} />}
      {message && <Notice>{message}</Notice>}
      <Button label="Save" busy={busy} onPress={() => void go()} />
      <Words kind="small">Links are shown only in the client&apos;s account, never emailed.</Words>
    </View>
  );
}
