import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { LessonRows, StandingNotice } from "@/components/admin/ai-team/training";
import { Empty } from "@/components/admin/RecordUI";
import { Notice, Tabs } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { lessonList, proposedCount, standing, type LessonView } from "@/lib/ai-team/training/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "AI team training", robots: { index: false, follow: false } };
/** A decision here can start saved tests once the page has been sent, which can take a few minutes. */
export const maxDuration = 300;

const BASE = "/admin/ai-team/training";
const DONE: Record<string, string> = {
  accepted: "Accepted.",
  refused: "Refused. No AI employee will read it.",
  updated: "Done.",
};
const THEN: Record<string, string> = {
  tests: "The saved tests are running now. It comes into use when they pass, and the inbox will say either way.",
  live: "It is in use from the next task.",
  held: "It is not in use yet: see below.",
};
const EMPTY: Record<LessonView, string> = {
  proposed: "Nothing is waiting for a decision.",
  in_force: "Nothing has been taught yet.",
  retired: "Nothing has been retired or refused.",
};

/**
 * Training: what AI employees are taught, and what is waiting for a decision. A correction on a
 * task applies to that task only; to apply again it has to be accepted here.
 */
export default async function TrainingPage({ searchParams }: { searchParams: Promise<{ view?: string; done?: string; then?: string }> }) {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_lessons", detail: "opened AI team training" });
  const { view, done, then } = await searchParams;
  const tab: LessonView = view === "in_force" || view === "retired" ? view : "proposed";
  const [stop, rows, proposed, stands] = await Promise.all([stopState(), lessonList(tab, { userId: actor.userId, mayManage: can(actor, "aiteam:manage") }), proposedCount(), standing()]);
  const mayTrain = can(actor, "aiteam:train");
  const said = done && DONE[done] ? [DONE[done], done === "refused" ? "" : (THEN[then ?? ""] ?? "")].filter(Boolean).join(" ") : null;

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title="Training"
        description="What your AI employees have been taught: facts, rules and methods. An answer in the inbox applies to that one task. To apply again, it has to be accepted here."
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {said && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone={then === "held" ? "warn" : "ok"} live>
            <span>{said}</span>
          </Notice>
        </div>
      )}

      {stands.map((s) => (
        <div key={s.id} style={{ marginBottom: 16 }}>
          <StandingNotice s={s} mayTrain={mayTrain} />
        </div>
      ))}

      <Tabs
        label="Training"
        items={[
          { label: "Proposed", href: BASE, active: tab === "proposed", count: proposed || undefined },
          { label: "In force", href: `${BASE}?view=in_force`, active: tab === "in_force" },
          { label: "Retired", href: `${BASE}?view=retired`, active: tab === "retired" },
        ]}
      />

      {rows.length === 0 ? <Empty>{EMPTY[tab]}</Empty> : <LessonRows rows={rows} viewerId={actor.userId} showState={tab === "retired"} />}

      {mayTrain && (
        <div className="ait-actions" style={{ marginTop: 20 }}>
          <Link className="pill pill-ghost" href={`${BASE}/new`}>
            Add a fact, rule or method
          </Link>
        </div>
      )}

      <h2 className="ait-h">What each AI employee has been trained on</h2>
      {stands.length === 0 ? (
        <p className="ait-facts">No AI employee has been hired yet.</p>
      ) : (
        <ul className="ait-list">
          {stands.map((s) => (
            <li key={s.id}>
              <Link href={`${BASE}/employee/${s.id}`}>{s.name}</Link>
              <small>
                The full text it is given at the start of every task, exactly as it reads it, and the lessons that feed it.
                {s.behind ? " It does not read the latest training yet." : ""}
              </small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
