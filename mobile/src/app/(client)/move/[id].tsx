import { router, useLocalSearchParams } from "expo-router";
import * as React from "react";
import { useLoad } from "@/lib/load";
import { useSend } from "@/lib/send";
import { Booked } from "@/ui/Booked";
import { TimePicker, type Chosen, type Groups } from "@/ui/forms";
import { Button, Card, Notice, Page, Waiting, Words } from "@/ui/kit";

export default function Move() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const path = `/api/mobile/v1/appointments/${id}/move`;
  const { data, error, refresh } = useLoad<{ when: string; closed: string | null; groups: Groups }>(path);
  const [chosen, setChosen] = React.useState<Chosen | null>(null);
  const { send, busy, message, answer } = useSend();

  if (answer?.status === "ok") return <Booked title="Your appointment has moved" words={answer.message ?? ""} />;
  if (!data) return <Page back><Waiting error={error} again={() => void refresh()} /></Page>;
  const go = async () => {
    const r = await send(path, { startsAt: chosen?.startsAt ?? "" });
    if (r.status === "error") void refresh();
  };
  // A time that has gone since it was chosen can't be moved to.
  const still = chosen && data.groups.some((g) => g.slots.some((s) => s.iso === chosen.startsAt)) ? chosen : null;
  return (
    <Page back>
      <Words kind="title">Move your appointment</Words>
      <Words>It is currently {data.when} (UK time).</Words>
      {data.closed ? (
        <Card>
          <Words>{data.closed}</Words>
          <Button label="Message us" tone="plain" onPress={() => router.navigate("/messages")} />
        </Card>
      ) : (
        <>
          <TimePicker groups={data.groups} chosen={still} choose={setChosen} />
          <Card>
            <Words kind="label">{still ? `${still.when} (UK time)` : "Choose a time above."}</Words>
            {message && <Notice>{message}</Notice>}
            <Button label="Move to this time" tone="gold" busy={busy} disabled={!still} onPress={() => void go()} />
          </Card>
        </>
      )}
    </Page>
  );
}
