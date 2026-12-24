import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setStatusAction } from "@/app/actions/ai-employees";
import { AbilityAskForm } from "@/components/admin/ai-team/AbilityAskForm";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Duties } from "@/components/admin/ai-team/Duties";
import { Fold } from "@/components/admin/ai-team/parts";
import { StandingNotice } from "@/components/admin/ai-team/training";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, Card, Notice, Stat, Stats } from "@/components/admin/ui";
import { getDb } from "@/db";
import { draftsFiled } from "@/lib/ai-team/activity";
import { briefKind } from "@/lib/ai-team/assign";
import { TASK_BUDGET } from "@/lib/ai-team/config";
import { employeeDetail } from "@/lib/ai-team/employee-queries";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopState } from "@/lib/ai-team/queries";
import { ABILITY_ASK } from "@/lib/ai-team/requests";
import { mayUse, minTaskBudgetCents, spendLevel } from "@/lib/ai-team/rules";
import { aiTeamContext } from "@/lib/ai-team/server";
import { templateByKey } from "@/lib/ai-team/templates";
import { TOOLS } from "@/lib/ai-team/tools/registry";
import { standing } from "@/lib/ai-team/training/queries";
import { TASK_BADGE, dateTime, dollars, employeeBadge, spentOf } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI employee", robots: { index: false, follow: false } };
/** Pausing or switching off stops what it was working on before the page comes back. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/employees";

/** What the page says once after something was done to this AI employee. */
const DONE: Record<string, (name: string) => string> = {
  hired: (name) => `${name} is saved as a draft. Run a trial to see how it does, then switch it on.`,
  hiredVideo: (name) => `${name} is saved as a draft. Switch it on, then write a script on the Videos page: approving a script gives it the work.`,
  hired_on: (name) => `${name} is hired and switched on. It can be given tasks.`,
  changed: () => "The change is in use.",
  testing: (name) => `${name}'s saved tests are running against the change. It comes into use when they pass, and the inbox will say. A change to its name, who looks after it, or its monthly or weekly limit is in use already: tests do not check those.`,
  unchanged: () => "Nothing was different, so nothing was changed.",
  on: (name) => `${name} is switched on. It can be given tasks.`,
  paused: (name) => `${name} is paused. It will be given nothing new, and what it was working on has been stopped.`,
  off: (name) => `${name} is switched off. It will be given nothing new, and what it was working on has been stopped.`,
  asked: () => "Your request for a new ability is on the developer's list.",
  duty_added: () => "The regular duty is added.",
  duty_paused: () => "The regular duty is paused. It will not run until it is resumed.",
  duty_resumed: () => "The regular duty is resumed. It runs next on its next date.",
  duty_removed: () => "The regular duty is removed.",
};

/** One AI employee: what it is for, what it may do, its limits, what it has done, and the buttons that change it. */
export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_employees", entityId: id, detail: "opened an AI employee" });
  const [stop, e, [stands], { done }, drafts] = await Promise.all([stopState(), employeeDetail(id), standing(id), searchParams, draftsFiled(getDb(), id)]);
  if (!e) notFound();

  const { employee, version, counts } = e;
  const mayManage = can(actor, "aiteam:manage");
  const mayPause = can(actor, "aiteam:stop");
  const mayAssign = can(actor, "aiteam:assign");
  const badge = employeeBadge({ status: employee.status, waiting: counts.waiting, working: counts.working });
  const held = TOOLS.filter((t) => mayUse(version, t.key));
  const does = held.filter((t) => !t.knows);
  const knows = held.filter((t) => t.knows);
  const template = templateByKey(employee.templateKey);
  const level = spendLevel(e.spentMicroUsd, employee.monthlyBudgetCents);
  const used = Math.min(100, Math.round((e.spentMicroUsd / (employee.monthlyBudgetCents * 10_000 || 1)) * 100));
  const makesVideos = briefKind(version) === "video";
  const said = done ? DONE[makesVideos && done === "hired" ? "hiredVideo" : done]?.(employee.name) : undefined;
  const canStart = !stop.stopped && aiTeamContext() !== null;
  const status = (to: "on" | "paused" | "off", words: string, busy: string, ghost = true) => (
    <ActionButton action={setStatusAction} fields={{ id, to }} busy={busy} className={ghost ? "pill pill-ghost" : "pill pill-teal"}>
      {words}
    </ActionButton>
  );

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title={employee.name} back={{ href: "/admin/ai-team", label: "AI team" }} stop={stop} viewerId={actor.userId} canStop={mayPause} />

      <p className="ait-facts" style={{ marginTop: -8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        <span>
          {template ? `Started from the ${template.name.toLowerCase()} template` : "Started blank"} · Version {version.number}
        </span>
      </p>

      {said && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="ok" live>
            <span>{said}</span>
          </Notice>
        </div>
      )}
      {stands && (stands.running.length > 0 || stands.behind) && (
        <div style={{ marginTop: 14 }}>
          <StandingNotice s={stands} mayTrain={can(actor, "aiteam:train")} />
        </div>
      )}

      <div className="ait-actions">
        {employee.status === "on" && mayAssign && canStart && (
          <Link className="pill pill-teal" href={makesVideos ? "/admin/ai-team/videos/new" : `/admin/ai-team/tasks/new?who=${id}`}>
            {makesVideos ? "Write a script" : "Give a task"}
          </Link>
        )}
        {employee.status === "draft" && mayManage && status("on", "Switch on", "Switching on…", false)}
        {(employee.status === "draft" || employee.status === "on") && mayManage && canStart && !makesVideos && (
          <Link className="pill pill-ghost" href={`/admin/ai-team/tasks/new?trial=${id}`}>
            Run a trial
          </Link>
        )}
        {mayManage && (
          <Link className="pill pill-ghost" href={`${BASE}/${id}/edit`}>
            Change
          </Link>
        )}
        {employee.status === "on" && mayPause && status("paused", "Pause", "Pausing…")}
        {employee.status === "paused" && mayManage && status("on", "Resume", "Resuming…", false)}
        {employee.status === "off" && mayManage && status("on", "Switch on again", "Switching on…", false)}
        {(employee.status === "on" || employee.status === "paused") && mayManage && status("off", "Switch off", "Switching off…")}
      </div>
      {employee.status === "draft" && (
        <p className="ait-facts">
          {makesVideos
            ? "It cannot be given work until it is switched on. It works only from a script approved on the Videos page, so it has no trial: its first video is made for real, and nothing is ever posted."
            : "It cannot be given tasks until it is switched on. A trial is one task done for real that files nothing: it costs about the same as one task."}
        </p>
      )}
      {employee.status === "paused" && <p className="ait-facts">Paused: it is given nothing new until it is resumed, and its regular duties do not start. The inbox says so when one is missed. Its settings, training and history are kept.</p>}
      {employee.status === "off" && (
        <p className="ait-facts">Switched off: it is given nothing new, and its regular duties do not start. The inbox says so when one is missed. Its settings, training and history are kept, and it can be switched on again.</p>
      )}

      <h2 className="ait-h">What it is for</h2>
      <Card>
        <dl className="ait-settings">
          <dt>Role</dt>
          <dd>{version.role}</dd>
          <dt>Duties</dt>
          <dd>
            <ul>
              {version.duties.map((duty, i) => (
                <li key={i}>{duty}</li>
              ))}
            </ul>
          </dd>
          <dt>Looked after by</dt>
          <dd>{firstName(e.owner) ?? "Nobody at the moment"}</dd>
        </dl>
      </Card>

      <h2 className="ait-h">What it may do</h2>
      <Card>
        <ul className="ait-list">
          {does.map((t) => (
            <li key={t.key}>
              <strong>{t.label}</strong>
              <small>{t.explains}</small>
            </li>
          ))}
        </ul>
        <p className="ait-facts">
          {knows.length ? `It knows: ${knows.map((t) => t.knows!.charAt(0).toLowerCase() + t.knows!.slice(1)).join("; ")}. ` : ""}
          It can do nothing that is not on this list. <Link href={`/admin/ai-team/training/employee/${id}`}>See what it has been trained on</Link>
        </p>
        {mayManage && (
          <Fold summary="Ask for a new ability" style={{ marginTop: 12 }}>
            <AbilityAskForm employeeId={id} max={ABILITY_ASK.max} />
          </Fold>
        )}
      </Card>

      <h2 className="ait-h">Limits</h2>
      <Card>
        <div className="ait-meter" data-level={level === "ok" ? undefined : level} role="img" aria-label={`${used}% of this month's spending limit used`}>
          <span style={{ width: `${used}%` }} />
        </div>
        <p className="ait-card-line">
          <small>{spentOf(e.spentMicroUsd, employee.monthlyBudgetCents)} this month</small>
        </p>
        <dl className="ait-settings" style={{ marginTop: 12 }}>
          <dt>Usual limit for one task</dt>
          <dd>{dollars(version.taskBudgetCents / 100)}</dd>
          <dt>Tasks it may be given each week</dt>
          <dd>{employee.weeklyItemLimit}</dd>
        </dl>
      </Card>

      <h2 className="ait-h">When it works</h2>
      <p className="ait-sub">When it is given a task, and on any regular duty set here.</p>
      <Duties employeeId={id} kind={briefKind(version)} canManage={mayManage} least={Math.ceil(minTaskBudgetCents(version.tools) / 100)} most={TASK_BUDGET.maxCents / 100} usual={Math.round(version.taskBudgetCents / 100)} />

      <h2 className="ait-h">Recent tasks</h2>
      {e.recent.length === 0 ? (
        <Empty>It has not been given a task yet.</Empty>
      ) : (
        <Card>
          <ul className="ait-list">
            {e.recent.map((t) => {
              const state = TASK_BADGE[t.state] ?? { label: t.state, tone: "neutral" as const };
              return (
                <li key={t.id}>
                  <Link href={`/admin/ai-team/tasks/${t.id}`}>{t.title}</Link> <Badge tone={state.tone}>{state.label}</Badge> {t.dryRun && <Badge>{t.savedTest ? "Test run" : "Trial"}</Badge>}
                  <small>{dateTime(t.createdAt)}</small>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <h2 className="ait-h">What it has done</h2>
      <Stats>
        <Stat label="Tasks given" value={counts.given} />
        <Stat label="Finished and checked" value={counts.done} />
        <Stat label="Not confirmed or failed" value={counts.notDone} />
        <Stat label="Questions it asked" value={counts.asked} />
        <Stat label="Cost of a finished task" value={counts.eachMicroUsd === null ? "–" : dollars(Math.round(counts.eachMicroUsd / 10_000) / 100)} hint="on average" />
      </Stats>
      <p className="ait-facts">These are counts, not a grade. Trials and test runs are left out.</p>

      {drafts.filed > 0 && (
        <>
          <h2 className="ait-h">What became of its drafts</h2>
          <Stats>
            <Stat label="Published as written" value={drafts.as_written} />
            <Stat label="Published after a person's changes" value={drafts.after_changes} />
            <Stat label="Not used" value={drafts.not_used} hint="deleted or archived" />
            <Stat label="Still with a person" value={drafts.with_a_person} />
          </Stats>
          <p className="ait-facts">Read from the blog itself, for the {drafts.filed === 1 ? "one blog draft" : `${drafts.filed} blog drafts`} it has filed. Nothing is published until a person has reviewed and approved it.</p>
        </>
      )}

      <p className="ait-facts" style={{ marginTop: 20 }}>
        <Link href={`${BASE}/${id}/history`}>History: every version, who made it and why</Link>
      </p>
    </div>
  );
}
