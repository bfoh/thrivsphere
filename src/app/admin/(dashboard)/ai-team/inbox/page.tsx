import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { InboxRows } from "@/components/admin/ai-team/parts";
import { Empty } from "@/components/admin/RecordUI";
import { Notice, Tabs } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { developerCount, inbox, stopState, waitingCount } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "AI team inbox", robots: { index: false, follow: false } };

const DONE: Record<string, string> = {
  answered: "Answer sent.",
  read: "Marked as read.",
  answered_rule: "Answer sent. Your rule is in Training as a proposal: nothing changes until it is accepted there.",
  answered_norule: "Answer sent, but the rule could not be saved. You can add it in Training.",
  tests_in_use: "The change is now in use, although a saved test failed. That is recorded.",
  tests_left_out: "Left out of use. The AI employee carries on as it was before.",
  tests_overtaken: "Answer saved. A newer change had already taken its place, so nothing else changed.",
};
const EMPTY = { waiting: "Nothing is waiting for you.", answered: "Nothing has been answered yet.", developer: "Nothing is waiting for the developer." };

/** What the AI team needs from a person: questions, and things the system raised about a task. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string; done?: string }> }) {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_requests", detail: "opened the AI team inbox" });
  const { view, done } = await searchParams;
  const tab = view === "answered" || view === "developer" ? view : "waiting";
  const [stop, rows, waiting, developer] = await Promise.all([stopState(), inbox(tab, { userId: actor.userId, mayManage: can(actor, "aiteam:manage") }), waitingCount(), developerCount()]);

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
          { label: "Waiting", href: "/admin/ai-team/inbox", active: tab === "waiting", count: waiting || undefined },
          { label: "Answered", href: "/admin/ai-team/inbox?view=answered", active: tab === "answered" },
          { label: "For the developer", href: "/admin/ai-team/inbox?view=developer", active: tab === "developer", count: developer || undefined },
        ]}
      />

      {tab === "developer" && <p className="ait-facts">Faults of the system itself, and abilities an AI employee asked for that only the developer can add.</p>}
      {rows.length === 0 ? <Empty>{EMPTY[tab]}</Empty> : <InboxRows rows={rows} now={new Date()} />}
    </div>
  );
}
