import { useLocalSearchParams } from "expo-router";
import { Thread } from "@/ui/Thread";

export default function StaffTalk() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Thread
      back
      path={`/api/mobile/v1/staff/messages/${encodeURIComponent(id)}`}
      intro="Private, inside their account. If they have emails on, they're told only that a message is waiting. Opening this is logged."
      none="No messages yet."
      placeholder="Write to this client…"
    />
  );
}
