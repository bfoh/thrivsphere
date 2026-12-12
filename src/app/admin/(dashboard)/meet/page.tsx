import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { Empty, Section } from "@/components/admin/RecordUI";
import { CopyLink, MeetSettingsForm, TeamCallForm } from "@/components/admin/MeetForms";
import { Badge, Notice, PageHeader, Stat, Stats, TableWrap, type Tone } from "@/components/admin/ui";
import { can } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import { liveKitConfig, liveKitRooms } from "@/lib/meet/livekit";
import { listRecords, openTeamCalls, qualityWords } from "@/lib/meet/records";
import { NEXT_PLAN, nextPlanCost, usageMonth } from "@/lib/meet/usage";
import { openConnections, readUsage } from "@/lib/meet/usage-store";
import { formatZonedDate } from "@/lib/time";

export const metadata: Metadata = { title: "Meetings", robots: { index: false, follow: false } };

const UK = "Europe/London";
const when = (d: Date) => d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: UK });
const clock = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: UK });
const whole = (n: number) => Math.round(n).toLocaleString("en-GB");
const ROLE: Record<string, string> = { host: "Host", cohost: "Co-host", participant: "Client", guest: "Guest" };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  in_progress: { label: "On now", tone: "ok" },
  completed: { label: "Finished", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "danger" },
  waiting: { label: "Waiting", tone: "warn" },
  scheduled: { label: "Booked", tone: "info" },
  expired: { label: "Not held", tone: "neutral" },
};
const ISSUE: Record<string, string> = { sound: "sound", picture: "picture", joining: "joining", dropped: "dropped out", screen: "screen sharing", other: "something else" };

/** Connections going on now: LiveKit's own count when it answers, otherwise ours. */
async function liveNow(db: ReturnType<typeof getDb>, now: Date): Promise<{ people: number; from: "livekit" | "here" }> {
  const config = liveKitConfig();
  if (config) {
    try {
      const answer = await Promise.race([
        liveKitRooms(config).live(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), 3000)),
      ]);
      return { people: answer.people, from: "livekit" };
    } catch (err) {
      console.error("[meet] live count failed", err instanceof Error ? err.name : "error");
    }
  }
  return { people: await openConnections(db, now), from: "here" };
}

export default async function MeetingsPage() {
  const actor = await requireCapability("appointment:manage:any", { entity: "meetings", action: "view", detail: "viewed meetings" });
  const db = getDb();
  const now = new Date();
  const manage = can(actor, "meet:manage");
  const ready = liveKitConfig() !== null;

  const [calls, records, figures, live] = await Promise.all([
    openTeamCalls(db, actor.userId, now),
    listRecords(db, { userId: actor.userId, everyone: manage, now }),
    manage ? readUsage(db, now) : null,
    manage ? liveNow(db, now) : null,
  ]);
  const month = usageMonth(now);
  const monthName = now.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });

  return (
    <div className="adm-page">
      <PageHeader title="Meetings" description="ThrivMeet, our own video calls. Client sessions are booked as usual; this page is for team calls and for what happened in past meetings." />

      {!ready && (
        <Notice tone="warn">
          ThrivMeet isn&apos;t connected yet, so sessions use each practitioner&apos;s own room. It needs the three LiveKit settings described in docs/thrivmeet.md.
        </Notice>
      )}

      {ready && (
        <Section title="Team call" subtitle="For supervision, a catch-up, or trying ThrivMeet out. Colleagues open the link signed in and ask to come in.">
          <TeamCallForm today={formatZonedDate(now, UK)} />
          {calls.length > 0 && (
            <ul className="adm-calls">
              {calls.map((c) => (
                <li key={c.publicId}>
                  <span>{when(c.startsAt)} to {clock(c.endsAt)}</span>
                  <a href={`/meet/${c.publicId}`} className="pill pill-ghost" style={{ padding: "10px 20px", fontSize: 13.5 }}>Open</a>
                  <CopyLink path={`/meet/${c.publicId}`} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title="Past meetings" subtitle={manage ? "Everyone's, newest first" : "Yours, newest first"}>
        {records.length === 0 ? (
          <Empty>No meetings yet.</Empty>
        ) : (
          <TableWrap>
            <table className="adm-table" data-stack>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Meeting</th>
                  <th scope="col">Lasted</th>
                  <th scope="col">Connection</th>
                  <th scope="col">Who came</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => {
                  const q = qualityWords(r.quality);
                  const s = STATUS[r.status] ?? STATUS.completed;
                  return (
                    <tr key={r.id}>
                      <td data-label="When">{when(r.startsAt)}</td>
                      <td data-label="Meeting">
                        {r.client ? <Link href={`/admin/clients/${r.client.id}`}>{r.client.name}</Link> : "Team call"}
                        <div className="adm-hint">with {r.mine ? "you" : r.hostName}</div>
                      </td>
                      <td data-label="Lasted">
                        {Math.max(1, Math.round(r.minutes))} min <Badge tone={s.tone}>{s.label}</Badge>
                      </td>
                      <td data-label="Connection">
                        <Badge tone={q.tone}>{q.label}</Badge>
                        {r.feedback.map((f, i) => (
                          <div key={i} className="adm-hint">
                            Rated {f.rating} of 5{f.issues.length > 0 && `: ${f.issues.map((x) => ISSUE[x] ?? x).join(", ")}`}
                            {f.comment && <> “{f.comment}”</>}
                          </div>
                        ))}
                      </td>
                      <td data-label="Who came">
                        <details className="adm-manage">
                          <summary>{r.people.length} {r.people.length === 1 ? "person" : "people"}</summary>
                          <ul className="adm-came">
                            {r.people.map((p, i) => (
                              <li key={i}>
                                <strong>{p.name}</strong> {r.client ? ROLE[p.role] : p.role === "host" ? "Host" : ""}, {Math.max(1, Math.round(p.minutes))} min
                                <div className="adm-hint">{p.visits.map((v) => `${clock(v.joinedAt)} to ${v.leftAt ? clock(v.leftAt) : "now"}`).join("; ")}</div>
                              </li>
                            ))}
                          </ul>
                        </details>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Section>

      {manage && figures && live && (
        <>
          <Section title={`Video allowance, ${monthName}`} subtitle="It starts again on the 1st. On LiveKit's free plan, calls stop when it runs out and nothing is charged.">
            <div className="adm-meter" role="img" aria-label={`About ${Math.round(figures.usage.percent)}% of this month's allowance used`}>
              <span style={{ width: `${Math.min(100, figures.usage.percent)}%` }} data-tone={figures.usage.percent >= figures.settings.fallbackAt ? "danger" : figures.usage.percent >= 75 ? "warn" : undefined} />
            </div>
            <p className="adm-hint" style={{ marginBottom: 18 }}>
              About {figures.usage.percent < 10 ? figures.usage.percent.toFixed(1) : Math.round(figures.usage.percent)}% used, day {month.dayOfMonth} of {month.days}.
            </p>
            <Stats>
              <Stat label="Time used" value={`${whole(figures.usage.minutes)} min`} hint={`Our estimate. ${whole(figures.usage.minutesLeft)} of ${whole(figures.settings.includedMinutes)} left. Counted per person: two people for an hour is 120`} />
              <Stat label="Data used" value={`${figures.usage.gb.toFixed(1)} GB`} hint={`Our estimate, ${Math.round(figures.usage.measuredShare * 100)}% of it measured by browsers. ${figures.usage.gbLeft.toFixed(1)} of ${whole(figures.settings.includedGb)} GB left`} />
              <Stat label="Meetings" value={figures.usage.meetings} hint={`Our records. ${Math.round(figures.usage.averageMinutes)} minutes on average`} />
              <Stat label="Connected now" value={live.people} hint={`${live.from === "livekit" ? "Reported by LiveKit" : "Our records; LiveKit didn't answer"}. Most at once this month: ${figures.usage.peak}`} />
            </Stats>
            <p style={{ margin: "18px 0 0", fontSize: 14, lineHeight: 1.6 }}>
              At this pace the month would come to about {whole(figures.usage.projectedMinutes)} minutes and {figures.usage.projectedGb.toFixed(0)} GB.{" "}
              {figures.usage.projectedMinutes <= figures.settings.includedMinutes && figures.usage.projectedGb <= figures.settings.includedGb
                ? "That is within the allowance, so it costs nothing."
                : `On LiveKit's paid ${NEXT_PLAN.name} plan that would cost about $${nextPlanCost(figures.usage.projectedMinutes, figures.usage.projectedGb).toFixed(0)} for the month. Nothing is bought automatically.`}{" "}
              LiveKit&apos;s exact figures are on{" "}
              <a href="https://cloud.livekit.io" target="_blank" rel="noopener noreferrer">its website</a>.
            </p>
          </Section>

          <Section title="ThrivMeet settings">
            <MeetSettingsForm settings={figures.settings} />
          </Section>
        </>
      )}
    </div>
  );
}
