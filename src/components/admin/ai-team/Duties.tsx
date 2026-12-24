import Link from "next/link";
import { removeDutyAction, setDutyActiveAction } from "@/app/actions/ai-duties";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { DutyForm } from "@/components/admin/ai-team/DutyForm";
import { Fold } from "@/components/admin/ai-team/parts";
import { Badge, Card, Notice } from "@/components/admin/ui";
import { getDb } from "@/db";
import { DUTIES } from "@/lib/ai-team/config";
import { WEEKDAYS, dutiesOf, ordinal, scheduleWords } from "@/lib/ai-team/duties";
import { TASK_BADGE, day, dollars, notStartedLine, weekdayTime } from "@/lib/ai-team/words";
import { firstName } from "@/lib/dashboard";

const DAYS = Array.from({ length: 28 }, (_, i) => ordinal(i + 1));

/**
 * One AI employee's regular duties: what each is, when it next runs, and whether the last run
 * started. Whoever may manage the AI team can pause, resume, remove and add one.
 *
 * `kind` is the form this AI employee's tasks take: only one that takes a request in words can
 * have a regular duty. `least`, `most` and `usual` are a task's spending limits for it, in whole
 * US dollars, as the form for giving a task has them.
 */
export async function Duties({ employeeId, kind, canManage, least, most, usual }: { employeeId: string; kind: "blog" | "request" | "video"; canManage: boolean; least: number; most: number; usual: number }) {
  const duties = await dutiesOf(getDb(), employeeId);
  const full = duties.length >= DUTIES.perEmployee;

  return (
    <Card id="duties" title="Regular duties" subtitle="A regular duty is the same task given again on a schedule. Each run spends money, up to its limit, and files its result for a person to read.">
      {duties.length === 0 ? (
        <p className="ait-facts" style={{ margin: 0 }}>
          {kind === "blog" ? "A blog draft needs its own brief each time, so it cannot repeat." : kind === "video" ? "A video starts from a script a person approves, so it cannot repeat." : "None yet."}
        </p>
      ) : (
        <ul className="ait-list">
          {duties.map((duty) => {
            const missed = notStartedLine(duty, duty.employee);
            const last = duty.lastTask;
            return (
              <li key={duty.id}>
                <strong style={{ overflowWrap: "anywhere" }}>{duty.title}</strong> {!duty.active && <Badge tone="warn">Paused</Badge>}
                <small>
                  {scheduleWords(duty.schedule)}, UK time · Up to {dollars(duty.budgetCents / 100)} each run · Set by {firstName(duty.setBy) ?? "someone who has left"}
                </small>
                <small>{duty.active ? `Next: ${weekdayTime(duty.nextRunAt)}` : "It will not run until it is resumed."}</small>
                {last && (
                  <small>
                    Last run: <Link href={`/admin/ai-team/tasks/${last.id}`}>{day(last.createdAt)}</Link> · {TASK_BADGE[last.state]?.label ?? "Ended"}
                  </small>
                )}
                {missed && (
                  <div style={{ marginTop: 8 }}>
                    <Notice tone="warn">
                      <span>{missed}</span>
                    </Notice>
                  </div>
                )}
                {typeof duty.brief.request === "string" && duty.brief.request !== duty.title && (
                  <Fold summary="What it is asked to do each time" style={{ marginTop: 10 }}>
                    <dl>
                      <div>
                        <dt>What to do</dt>
                        <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{duty.brief.request}</dd>
                      </div>
                    </dl>
                  </Fold>
                )}
                {canManage && (
                  <div className="ait-actions">
                    <ActionButton action={setDutyActiveAction} fields={{ id: duty.id, active: duty.active ? "0" : "1" }} busy={duty.active ? "Pausing…" : "Resuming…"} className="pill pill-ghost">
                      {duty.active ? "Pause" : "Resume"}
                    </ActionButton>
                    <ActionButton action={removeDutyAction} fields={{ id: duty.id }} busy="Removing…" className="pill pill-ghost">
                      Remove
                    </ActionButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {duties.length > 0 && kind === "blog" && <p className="ait-facts">A blog draft needs its own brief each time, so it cannot repeat. These were set before this AI employee drafted blog posts, and will not start.</p>}
      {duties.length > 0 && kind === "video" && <p className="ait-facts">A video starts from a script a person approves, so it cannot repeat. These were set before this AI employee made videos, and will not start.</p>}
      {!canManage && kind === "request" && <p className="ait-facts">Only the founder can set or change a regular duty.</p>}
      {canManage &&
        kind === "request" &&
        (full ? (
          <p className="ait-facts">{DUTIES.perEmployee} is the most one AI employee may have. Remove one to add another.</p>
        ) : (
          <Fold summary="Add a regular duty" style={{ marginTop: duties.length ? 16 : 12 }}>
            <div style={{ padding: "4px 14px 14px" }}>
              {/* Keyed by how many there are, so the form is empty again once one has been added. */}
              <DutyForm key={duties.length} employeeId={employeeId} least={least} most={most} usual={usual} weekdays={WEEKDAYS} days={DAYS} />
            </div>
          </Fold>
        ))}
    </Card>
  );
}
