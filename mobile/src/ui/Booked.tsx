import { router } from "expo-router";
import { Button, Notice, Page, Words } from "./kit";

export function Booked({ title = "You're booked", words }: { title?: string; words: string }) {
  return (
    <Page back>
      <Words kind="title">{title}</Words>
      <Notice tone="calm">{words}</Notice>
      <Button
        label="See my appointments"
        onPress={() => router.dismissTo("/appointments")}
      />
    </Page>
  );
}
