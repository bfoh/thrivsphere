import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { Empty, Section } from "@/components/admin/RecordUI";
import { MeetChecks } from "@/components/admin/MeetChecks";
import { CopyLink, MeetSettingsForm, TeamCallForm } from "@/components/admin/MeetForms";
import { Badge, Notice, PageHeader, Stat, Stats, TableWrap, type Tone } from "@/components/admin/ui";
import { can } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import { liveKitConfig, liveKitRooms } from "@/lib/meet/livekit";
import { listRecords, openTeamCalls, qualityWords } from "@/lib/meet/records";
import { turnConfig } from "@/lib/meet/turn";
import { NEXT_PLAN, RELAY_PER_GB, nextPlanCost, usageMonth } from "@/lib/meet/usage";
import { openConnections, readQuality, readUsage, type Quality } from "@/lib/meet/usage-store";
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

const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const ms = (n: number | null) => (n === null ? "–" : `${Math.round(n)} ms`);

function QualityTable({ engines }: { engines: Record<"livekit" | "direct", Quality> }) {
  const rows = [["LiveKit", engines.livekit], ["Direct calls", engines.direct]] as const;
  if (rows.every(([, q]) => q.calls + q.failures === 0)) return <Empty>No calls yet this month.</Empty>;
  return (
    <TableWrap>
      <table className="adm-table" data-stack>
        <thead>
          <tr>
            {["Service", "Connected", "Time to join", "First sound", "First picture", "Delay", "Lost", "Unevenness", "Dropped and recovered", "Freezes"].map((h) => (
              <th key={h} scope="col">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.filter(([, q]) => q.calls + q.failures > 0).map(([name, q]) => (
            <tr key={name}>
              <td data-label="Service">{name}</td>
              <td data-label="Connected">{q.calls}{q.failures > 0 && <div className="adm-hint">{q.failures} failed</div>}</td>
              <td data-label="Time to join">{seconds(q.joinMs)}</td>
              <td data-label="First sound">{seconds(q.firstAudioMs)}</td>
              <td data-label="First picture">{seconds(q.firstVideoMs)}</td>
              <td data-label="Delay">{ms(q.rttMs)}</td>
              <td data-label="Lost">{q.packetLoss === null ? "–" : `${q.packetLoss.toFixed(1)}%`}</td>
              <td data-label="Unevenness">{ms(q.jitterMs)}</td>
              <td data-label="Dropped and recovered">{q.reconnects}</td>
              <td data-label="Freezes">{q.freezes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export default async function MeetingsPage() {
  const actor = await requireCapability("appointment:manage:any", { entity: "meetings", action: "view", detail: "viewed meetings" });
  const db = getDb();
  const now = new Date();
  const manage = can(actor, "meet:manage");
  const setUp = { livekit: liveKitConfig() !== null, direct: turnConfig() !== null };
  const ready = setUp.livekit || setUp.direct;

  const [calls, records, figures, live, quality] = await Promise.all([
    openTeamCalls(db, actor.userId, now),
    listRecords(db, { userId: actor.userId, everyone: manage, now }),
    manage ? readUsage(db, now) : null,
    manage ? liveNow(db, now) : null,
    manage ? readQuality(db, now) : null,
  ]);
  const month = usageMonth(now);
  const monthName = now.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });

  return (
    <div className="adm-page">
      <PageHeader title="Meetings" description="ThrivMeet, our own video calls. Client sessions are booked as usual; this page is for team calls and for what happened in past meetings." />

      {!ready && (
        <Notice tone="warn">
          ThrivMeet isn&apos;t connected yet, so sessions use each practitioner&apos;s own room. It needs the settings described in docs/thrivmeet.md.
        </Notice>
      )}

      {ready && (
        <Section title="Team call" subtitle="For supervision, a catch-up, or trying ThrivMeet out. Colleagues open the link signed in and ask to come in.">
          <TeamCallForm today={formatZonedDate(now, UK)} engines={manage && setUp.livekit && setUp.direct} />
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

      {manage && figures && live && quality && (
        <>
          <Section title={`LiveKit allowance, ${monthName}`} subtitle="It starts again on the 1st. On LiveKit's free plan, calls stop when it runs out and nothing is charged.">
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

          {(setUp.direct || figures.direct.meetings > 0) && (
            <Section title={`Direct calls, ${monthName}`} subtitle="These use none of LiveKit's allowance. What goes through Cloudflare's relay counts towards its own.">
              <div className="adm-meter" role="img" aria-label={`About ${Math.round(figures.direct.percent)}% of this month's relay allowance used`}>
                <span style={{ width: `${Math.min(100, figures.direct.percent)}%` }} data-tone={figures.direct.percent >= figures.settings.fallbackAt ? "danger" : figures.direct.percent >= 75 ? "warn" : undefined} />
              </div>
              <p className="adm-hint" style={{ marginBottom: 18 }}>About {figures.direct.percent < 10 ? figures.direct.percent.toFixed(1) : Math.round(figures.direct.percent)}% of the relay allowance used.</p>
              <Stats>
                <Stat label="Relayed" value={`${figures.direct.relayGb.toFixed(1)} GB`} hint={`Our estimate. ${whole(Math.max(0, figures.settings.relayIncludedGb - figures.direct.relayGb))} of ${whole(figures.settings.relayIncludedGb)} GB left`} />
                <Stat label="Browser to browser" value={`${figures.direct.directGb.toFixed(1)} GB`} hint="Our estimate. Free, however much" />
                <Stat label="Meetings" value={figures.direct.meetings} hint={`Our records. ${whole(figures.direct.minutes)} minutes, counted per person`} />
                <Stat label="Connections" value={figures.direct.relayed + figures.direct.direct} hint={`${figures.direct.relayed} through the relay, ${figures.direct.direct} straight across`} />
              </Stats>
              <p style={{ margin: "18px 0 0", fontSize: 14, lineHeight: 1.6 }}>
                At this pace the month would come to about {figures.direct.projectedRelayGb.toFixed(0)} GB relayed.{" "}
                {figures.direct.projectedRelayGb <= figures.settings.relayIncludedGb
                  ? "That is within the allowance."
                  : `Cloudflare would charge about $${((figures.direct.projectedRelayGb - figures.settings.relayIncludedGb) * RELAY_PER_GB).toFixed(0)} for the rest. Unlike LiveKit's free plan, it doesn't stop at the allowance.`}{" "}
                Cloudflare&apos;s exact figures are on{" "}
                <a href="https://dash.cloudflare.com" target="_blank" rel="noopener noreferrer">its website</a>, under Realtime.
              </p>
            </Section>
          )}

          <Section title={`How calls went, ${monthName}`} subtitle="The middle figure of everyone's, with nothing about who they were.">
            <QualityTable engines={quality.engines} />
            <p className="adm-hint" style={{ margin: "14px 0 0" }}>
              {quality.moves === 0 ? "No call has had to move to the other service." : `${quality.moves} ${quality.moves === 1 ? "call" : "calls"} moved to the other service.`}
              {quality.browsers.length > 0 && ` Failures by browser: ${quality.browsers.map((b) => `${b.browser} ${b.failures}`).join(", ")}.`}
            </p>
          </Section>

          <Section title="Test the video services" subtitle="Tries each part for real, with nobody in the call.">
            <MeetChecks />
          </Section>

          <Section title="ThrivMeet settings">
            <MeetSettingsForm settings={figures.settings} setUp={setUp} />
          </Section>
        </>
      )}
    </div>
  );
}
