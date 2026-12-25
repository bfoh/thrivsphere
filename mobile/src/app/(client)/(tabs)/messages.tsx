import { Thread } from "@/ui/Thread";

export default function Messages() {
  return (
    <Thread
      path="/api/mobile/v1/messages"
      title="Messages"
      intro="A private way to reach us between sessions. Messages are not monitored around the clock, so please use Urgent help if you need help now."
      none="No messages yet. Write whenever you like."
      placeholder="Write to your practitioner…"
    />
  );
}
