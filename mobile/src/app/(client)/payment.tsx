import { router, useLocalSearchParams } from "expo-router";
import { Button, Notice, Page, Words } from "@/ui/kit";

/**
 * After Stripe. This screen settles nothing: the payment is confirmed by
 * Stripe's own message to our server, so it says only what is known.
 */
export default function Payment() {
  const { result, booking } = useLocalSearchParams<{ result?: string; booking?: string }>();
  const booked = booking === "1";
  const see = () => router.dismissTo("/appointments");
  const [title, words] =
    result === "paid"
      ? [
          "Thank you",
          booked
            ? "Your Initial Wellbeing Consultation is being confirmed now. You'll receive a confirmation and a receipt by email, and the appointment appears under Appointments within a minute or two. If anything looks wrong, message us and we'll sort it out."
            : "Your sessions are being added to your account now. If they don't appear within a minute or two, pull down to refresh. If anything looks wrong, message us and we'll sort it out.",
        ]
      : result === "cancelled"
        ? ["Payment cancelled", booked ? "Nothing has been charged, and the appointment is not booked. You can choose a time again whenever you're ready." : "Nothing has been charged."]
        : ["Did you finish paying?", `If you did, ${booked ? "your appointment" : "your sessions"} will appear under Appointments within a minute or two. If you didn't, nothing has been charged.`];
  return (
    <Page>
      <Words kind="title">{title}</Words>
      <Notice tone="calm">{words}</Notice>
      <Button label="See my appointments" tone="gold" onPress={see} />
      {result !== "paid" && <Button label={booked ? "Choose a time" : "Try again"} tone="plain" onPress={() => router.replace(booked ? "/book" : "/buy")} />}
      {result === "cancelled" && <Words kind="small">If cost is a barrier, please talk to us before deciding not to come. Concessionary places may be available.</Words>}
    </Page>
  );
}
