import { ListSkeleton } from "@/components/admin/mail/MailList";

export default function MailLoading() {
  return (
    <div style={{ padding: 24, maxWidth: 720 }}>
      <ListSkeleton />
    </div>
  );
}
