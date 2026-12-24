import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addStartingTestsAction } from "@/app/actions/ai-training";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { SavedTests, StandingNotice } from "@/components/admin/ai-team/training";
import { Badge, Notice } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { trainedOn } from "@/lib/ai-team/training/queries";
import { LESSON_BADGE, VERSION_BADGE, checkWords, dateTime, estimateWords } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team training", robots: { index: false, follow: false } };
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/training";
/** How each kind of lesson reaches an AI employee. */
/** What the page says after a saved test was added here. */
const DONE: Record<string, string> = {
  saved: "Saved as a test. It will be run before the next change to this AI employee comes into use.",
  added: "The starting tests were added. They will be run before the next change to this AI employee comes into use.",
};
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const REACHES: Record<string, string> = {
  rule: "Written into the text above.",
  method: "Listed above by its title. It reads the steps when a task calls for them.",
  fact: "Not in the text above. It is handed over when a task reads the services and prices.",
};

/** What one AI employee has been trained on: the text it is given, exactly as it reads it, and what feeds it. */
export default async function TrainedOnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const [{ id }, { done }] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", entityId: id, detail: "opened what an AI employee has been trained on" });
  const [stop, e] = await Promise.all([stopState(), trainedOn(id)]);
  if (!e) notFound();
  const mayTrain = can(actor, "aiteam:train");
  const inUse = e.cases.filter((c) => c.active).length;

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title={`What ${e.name} has been trained on`} back={{ href: BASE, label: "Training" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      {done && DONE[done] && (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="ok" live>
            <span>{DONE[done]}</span>
          </Notice>
        </div>
      )}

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

      <h2 className="ait-h" id="saved-tests">
        Saved tests
      </h2>
      <p className="ait-sub">
        A saved test is a task to do again, with nothing filed, and what the system checks about how it went. The tests in use are run before a change to {e.name} comes into use. They check only what the system can see for itself, so a person
        still reads its work.
        {inUse > 0 ? ` Running the ${inUse === 1 ? "one" : inUse} in use is likely to cost ${estimateWords(e.estimate)}.` : ""}
      </p>
      {e.cases.length === 0 ? (
        <p className="ait-facts" style={{ marginTop: 0 }}>
          None yet. A test is saved when a rule that came from a task is accepted, and a person who may train can save any task that has ended as a test, from the task&apos;s own page.
        </p>
      ) : (
        <SavedTests cases={e.cases} mayTrain={mayTrain} back={`${BASE}/employee/${e.id}`} />
      )}

      {e.starting.length > 0 && (
        <>
          <h3 className="ait-h" style={{ fontSize: "var(--fs-base)" }}>
            Starting tests you can add
          </h3>
          <p className="ait-sub">
            Suggested by the developer for an AI employee of this kind, from the rules it is given. None has been run yet, so read them first: a test that expects the wrong thing holds a change back until a person decides. Adding them costs
            nothing. Running {e.starting.length === 1 ? "it" : `all ${e.starting.length}`} is likely to cost{" "}
            {estimateWords({ likelyCents: e.starting.length * e.estimate.eachCents, mostCents: e.starting.length * e.live.taskBudgetCents })}, each time they are run.
          </p>
          <ul className="ait-list">
            {e.starting.map((test) => (
              <li key={test.title}>
                <strong>{test.title}</strong>
                <small>{test.why}</small>
                <small>It passes when: {test.checks.map((check) => lowerFirst(checkWords(check))).join("; ")}.</small>
              </li>
            ))}
          </ul>
          {mayTrain && (
            <div className="ait-actions" style={{ marginTop: 12 }}>
              <ActionButton action={addStartingTestsAction} fields={{ id: e.id }} busy="Adding…" className="pill pill-ghost">
                {e.starting.length === 1 ? "Add this test" : `Add these ${e.starting.length} tests`}
              </ActionButton>
            </div>
          )}
        </>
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
