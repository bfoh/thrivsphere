import type { Metadata } from "next";
import Link from "next/link";
import { startTeamAgain, saveWhyStopped, stopEverything } from "@/app/actions/ai-team";
import { AiTeamHead, StopIcon } from "@/components/admin/ai-team/AiTeamHead";
import { Card, FormField, Notice, field } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { platformsFromEnv } from "@/lib/ai-team/media/platforms";
import { starters, stopState, tasksInProgress, tasksInterrupted } from "@/lib/ai-team/queries";
import { STOP_REASON_MAX } from "@/lib/ai-team/stop";
import { onlyCanStart, stoppedLine, taskNow, type StoppedNow } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Stop all AI employees", robots: { index: false, follow: false } };

const quiet = { fontSize: "var(--fs-base)", color: "var(--a-muted)" };

/**
 * One page, two states. Before: what stopping does, what is running, and one button.
 * After: who stopped it and when, what was interrupted, and how it starts again.
 */
export default async function StopPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const actor = await requireAiTeam("aiteam:stop", { entity: "ai_settings", detail: "opened the AI team's stop page" });
  const [stop, founders, { saved }] = await Promise.all([stopState(), starters(), searchParams]);
  const youMayStart = can(actor, "aiteam:manage");
  const names = founders.map((f) => f.displayName);

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title={stop.stopped ? "Everything is stopped" : "Stop all AI employees"} back={{ href: "/admin/ai-team", label: "AI team" }} />
      <div className="ait-stop">
        {stop.stopped ? <AfterStop stop={stop} viewerId={actor.userId} names={names} youMayStart={youMayStart} saved={!!saved} /> : <BeforeStop names={names} youMayStart={youMayStart} />}
      </div>
    </div>
  );
}

async function BeforeStop({ names, youMayStart }: { names: (string | null)[]; youMayStart: boolean }) {
  const running = await tasksInProgress();
  return (
    <>
      <p>Every AI employee stops now. Work in progress is interrupted and nothing new starts.{platformsFromEnv().on.length > 0 && " Approved videos that have not gone out yet are called back."}</p>
      <p>Nothing is deleted. {onlyCanStart(names, youMayStart)}</p>
      {running.length > 0 && (
        <Card style={{ padding: "6px 16px", margin: "18px 0 10px" }}>
          <ul className="ait-list" aria-label="Working now">
            {running.map((t) => (
              <li key={t.id}>
                {t.employee}
                <small>
                  {t.title}. {taskNow(t)}
                </small>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <form action={stopEverything}>
        <button type="submit" className="pill pill-danger">
          <StopIcon />
          Stop everything now
        </button>
      </form>
      <Link className="ait-stop-back" href="/admin/ai-team">
        Go back
      </Link>
    </>
  );
}

async function AfterStop({ stop, viewerId, names, youMayStart, saved }: { stop: StoppedNow; viewerId: string; names: (string | null)[]; youMayStart: boolean; saved: boolean }) {
  const interrupted = await tasksInterrupted(stop.at);
  return (
    <>
      <Notice tone="warn">
        <span>{stoppedLine(stop, viewerId, new Date())} Nothing was deleted.</span>
      </Notice>

      {interrupted.length > 0 && (
        <Card style={{ padding: "6px 16px", margin: "16px 0" }}>
          <ul className="ait-list" aria-label="Interrupted tasks">
            {interrupted.map((t) => (
              <li key={t.id}>
                {t.title}
                <small>{t.employee}. Interrupted. It can be run again.</small>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <form action={saveWhyStopped} style={{ marginTop: 16 }}>
        <FormField label="Why? (optional)" htmlFor="reason">
          <textarea id="reason" name="reason" rows={3} maxLength={STOP_REASON_MAX} defaultValue={stop.reason ?? ""} style={field} />
        </FormField>
        <button type="submit" className="pill pill-ghost" style={{ minHeight: 48 }}>
          Save the reason
        </button>
        {saved && (
          <p className="adm-hint" role="status">
            Saved.
          </p>
        )}
      </form>

      <h2 className="ait-h">Starting again</h2>
      <p style={quiet}>Interrupted tasks stay stopped until someone runs them again.</p>
      {youMayStart ? (
        <form action={startTeamAgain}>
          <button type="submit" className="pill pill-ghost" style={{ minHeight: 48, marginTop: 0 }}>
            Start the AI team again
          </button>
        </form>
      ) : (
        <p style={quiet}>{onlyCanStart(names, false, "the AI team")}</p>
      )}
    </>
  );
}
