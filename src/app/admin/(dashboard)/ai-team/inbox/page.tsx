import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { InboxRows } from "@/components/admin/ai-team/parts";
import { Empty } from "@/components/admin/RecordUI";
import { Notice, Tabs } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { inbox, stopState, waitingCount } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "AI team inbox", robots: { index: false, follow: false } };

const DONE: Record<string, string> = { answered: "Answer sent.", read: "Marked as read." };

/** What the AI team needs from a person: questions, and things the system raised about a task. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string; done?: string }> }) {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_requests", detail: "opened the AI team inbox" });
  const { view, done } = await searchParams;
  const answered = view === "answered";
  const [stop, rows, waiting] = await Promise.all([stopState(), inbox(answered ? "answered" : "waiting"), waitingCount()]);

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title="Inbox" description="Questions from your AI employees, and anything the system needs you to know about a task." stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      {done && DONE[done] && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="ok" live>
            <span>{DONE[done]}</span>
          </Notice>
        </div>
      )}

      <Tabs
        label="Inbox"
        items={[
          { label: "Waiting", href: "/admin/ai-team/inbox", active: !answered, count: waiting || undefined },
          { label: "Answered", href: "/admin/ai-team/inbox?view=answered", active: answered },
        ]}
      />

      {rows.length === 0 ? <Empty>{answered ? "Nothing has been answered yet." : "Nothing is waiting for you."}</Empty> : <InboxRows rows={rows} now={new Date()} />}
    </div>
  );
}
