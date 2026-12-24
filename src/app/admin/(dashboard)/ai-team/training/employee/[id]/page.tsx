import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { SavedTests, StandingNotice } from "@/components/admin/ai-team/training";
import { Badge } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { trainedOn } from "@/lib/ai-team/training/queries";
import { LESSON_BADGE, VERSION_BADGE, dateTime } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team training", robots: { index: false, follow: false } };
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/training";
/** How each kind of lesson reaches an AI employee. */
const REACHES: Record<string, string> = {
  rule: "Written into the text above.",
  method: "Listed above by its title. It reads the steps when a task calls for them.",
  fact: "Not in the text above. It is handed over when a task reads the services and prices.",
};

/** What one AI employee has been trained on: the text it is given, exactly as it reads it, and what feeds it. */
export default async function TrainedOnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", entityId: id, detail: "opened what an AI employee has been trained on" });
  const [stop, e] = await Promise.all([stopState(), trainedOn(id)]);
  if (!e) notFound();
  const mayTrain = can(actor, "aiteam:train");

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title={`What ${e.name} has been trained on`} back={{ href: BASE, label: "Training" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      <StandingNotice s={e} mayTrain={mayTrain} />

      <h2 className="ait-h">What it is given at the start of every task</h2>
      <p className="ait-sub">Exactly as it reads it, in version {e.live.number}. The first part was written when it was hired. The rest is written by the system from what it can do and what it has been taught.</p>
      <p className="ait-detail ait-reads">{e.reads}</p>

      <h2 className="ait-h">The lessons that feed it</h2>
      {e.lessons.length === 0 ? (
        <p className="ait-facts" style={{ marginTop: 0 }}>
          Nothing has been taught yet.
        </p>
      ) : (
        <ul className="ait-list">
          {e.lessons.map((l) => {
            const kind = LESSON_BADGE[l.kind] ?? { label: l.kind, tone: "neutral" as const };
            return (
              <li key={l.lessonId}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
                  <Badge tone={kind.tone}>{kind.label}</Badge>
                  <Link href={`${BASE}/${l.lessonId}`}>{l.title}</Link>
                </div>
                <small>
                  {REACHES[l.kind]}
                  {l.changedSince ? " It has been changed in Training since this version was made." : ""}
                </small>
              </li>
            );
          })}
        </ul>
      )}

      <h2 className="ait-h">Saved tests</h2>
      {e.cases.length === 0 ? (
        <p className="ait-facts" style={{ marginTop: 0 }}>
          None yet. A test is saved when a rule that came from a task is accepted: that task, done again with nothing filed.
        </p>
      ) : (
        <SavedTests cases={e.cases} mayTrain={mayTrain} back={`${BASE}/employee/${e.id}`} />
      )}

      <h2 className="ait-h">Versions</h2>
      <p className="ait-sub">Each change to what it reads makes a new version. A task keeps the version it started with.</p>
      <ul className="ait-list">
        {e.versions.map((v) => {
          const badge = VERSION_BADGE[v.state] ?? { label: v.state, tone: "neutral" as const };
          return (
            <li key={v.id}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
                <strong>Version {v.number}</strong>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              <small>
                {firstName(v.author) ?? "Someone who has left"} · {dateTime(v.createdAt)}
                {v.reason ? ` · ${v.reason}` : ""}
              </small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
