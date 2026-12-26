import type { Metadata } from "next";
import { providerLabel } from "@/lib/meet/rules";
import { hasRoom, thrivMeetConfigured } from "@/lib/meet/server";
import { getStaffAvailability } from "@/lib/queries/staff-availability";
import { Section, Empty } from "@/components/admin/RecordUI";
import { Notice, PageHeader, Tabs } from "@/components/admin/ui";
import { blockPosition, DAY_NAMES, hourMarks, shortDate, trackRange, WEEK_ORDER } from "@/lib/availability-view";
import { clock, dayHeading } from "@/lib/dashboard";
import {
  AddRuleForm,
  BlockDateForm,
  DefaultRoomForm,
  OpenHoursForm,
  RemoveExceptionButton,
  RemoveRuleButton,
} from "@/components/admin/AvailabilityForms";

export const metadata: Metadata = { title: "Availability", robots: { index: false, follow: false } };

export default async function AvailabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ practitioner?: string }>;
}) {
  const now = new Date();
  const { practitioner } = await searchParams;
  // Checks and logs the access.
  const { actor, staff, ownerId, forOther, whose, named, rules, extraHours, blocked, slotCount, slotDays, room } = await getStaffAvailability(practitioner, now);

  return (
    <div className="adm-page adm-page--narrow">
      <PageHeader
        title="Availability"
        description={
          <>
            Times are London time and follow the clocks — 6pm stays 6pm through a BST change. Clients are offered every
            practitioner&apos;s free times together, and each booking goes to whoever is free.
          </>
        }
      />

      {staff.length > 1 && (
        <div style={{ marginBottom: 24 }}>
          <Tabs
            label="Practitioner"
            items={staff.map((s) => ({
              label: s.id === actor.userId ? "You" : s.name,
              href: s.id === actor.userId ? "/admin/availability" : `/admin/availability?practitioner=${s.id}`,
              active: s.id === ownerId,
            }))}
          />
        </div>
      )}

      {!named && (rules.length > 0 || extraHours.length > 0) && (
        <div style={{ marginBottom: 24 }}>
          <Notice tone="warn">
            <span>
              <strong>No name set.</strong>{" "}
              {forOther
                ? "Clients can't choose this practitioner by name, only \"First available\". They can add it on this website: their picture at the top right, then Manage account and Update profile."
                : "Clients can't choose you by name, only \"First available\". Press your picture at the top right, then Manage account and Update profile, and add your first and last name."}
            </span>
          </Notice>
        </div>
      )}

      {!hasRoom(room) && (rules.length > 0 || extraHours.length > 0) && (
        <div style={{ marginBottom: 24 }}>
          <Notice tone="warn">
            <span>
              <strong>No meeting room set.</strong> Clients can already book {forOther ? "these" : "your"} hours, but would have nowhere to join. Choose a room just below.
            </span>
          </Notice>
        </div>
      )}

      <Section
        title={`${whose} default meeting room`}
        subtitle={hasRoom(room) ? `${providerLabel(room.provider)}, used for every new booking` : "Not set: clients will see nowhere to join until it is"}
      >
        <DefaultRoomForm practitionerId={forOther} provider={room.provider} hasLink={!!room.meetingLinkEncrypted} thrivMeet={thrivMeetConfigured()} />
      </Section>

      <Section title="Weekly pattern" subtitle="Repeats every week until removed">
        <AddRuleForm practitionerId={forOther} />
        <div style={{ marginTop: 18 }}>
          {rules.length === 0 ? (
            <Empty>No weekly hours set. Clients can only book extra hours opened below.</Empty>
          ) : (
            <WeekGrid rules={rules} />
          )}
        </div>
      </Section>

      <Section title="Extra hours" subtitle="Add appointment times on a date outside the weekly pattern. Clients can book these straight away, even today; the weekly pattern needs 24 hours' notice.">
        <OpenHoursForm practitionerId={forOther} />
        <ExceptionList entries={extraHours} empty="No extra hours." />
      </Section>

      <Section id="blocked-time" title="Blocked time" subtitle="Leave, training, or anything else that overrides the weekly pattern">
        <BlockDateForm practitionerId={forOther} />
        <ExceptionList entries={blocked} empty="Nothing blocked." />
      </Section>

      <Section title="Next 14 days" subtitle={`${slotCount} bookable slot${slotCount === 1 ? "" : "s"} — what clients can choose from`}>
        {slotCount === 0 ? (
          <Empty>No bookable slots. Check the weekly pattern, extra hours and blocked time.</Empty>
        ) : (
          <dl className="adm-slotdays">
            {slotDays.map((d) => (
              <div key={d.date}>
                <dt>{dayHeading(d.date, now)}</dt>
                <dd>
                  {d.times.map((t) => (
                    <span key={t.toISOString()} className="adm-slot">
                      {clock(t)}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Section>
    </div>
  );
}

function ExceptionList({
  entries,
  empty,
}: {
  entries: { id: string; date: string; startTime: string | null; endTime: string | null; reason: string | null }[];
  empty: string;
}) {
  return (
    <div style={{ marginTop: 18 }}>
      {entries.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {entries.map((e) => (
            <li key={e.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, color: "var(--ink)" }}>
              <span>
                <strong style={{ color: "var(--navy)" }}>{shortDate(e.date)}</strong>{" "}
                {e.startTime ? `${e.startTime.slice(0, 5)}–${e.endTime?.slice(0, 5)}` : "all day"}
                {e.reason && <span style={{ color: "var(--navy-soft)" }}> — {e.reason}</span>}
              </span>
              <span style={{ marginLeft: "auto" }}><RemoveExceptionButton exceptionId={e.id} /></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The weekly pattern as a diary: one row per day, Monday first, with each
 * stretch of hours drawn on a timeline and written out beside it.
 */
function WeekGrid({ rules }: { rules: { id: string; dayOfWeek: number; startTime: string; endTime: string; timezone: string }[] }) {
  const range = trackRange(rules);
  const marks = hourMarks(range);
  const at = (h: number) => ((h - range.from) / (range.to - range.from)) * 100;
  return (
    <div className="adm-weekgrid" style={{ ["--span" as string]: range.to - range.from }}>
      <div className="adm-weekgrid-scale" aria-hidden="true">
        <span />
        <div className="adm-weekgrid-marks">
          {marks.map((h) => (
            <span key={h} style={{ left: `${at(h)}%` }}>
              {String(h).padStart(2, "0")}:00
            </span>
          ))}
        </div>
      </div>
      {WEEK_ORDER.map((dow) => {
        const day = rules
          .filter((r) => r.dayOfWeek === dow)
          .sort((a, b) => a.startTime.localeCompare(b.startTime));
        return (
          <div key={dow} className="adm-weekgrid-row" data-empty={day.length === 0 || undefined}>
            <span className="adm-weekgrid-day">{DAY_NAMES[dow].slice(0, 3)}</span>
            <div className="adm-weekgrid-track" aria-hidden="true">
              {day.map((r) => {
                const p = blockPosition(r.startTime, r.endTime, range);
                return (
                  <span key={r.id} className="adm-weekgrid-block" style={{ left: `${p.left}%`, width: `${p.width}%` }}>
                    {r.startTime.slice(0, 5)}–{r.endTime.slice(0, 5)}
                  </span>
                );
              })}
            </div>
            <ul className="adm-weekgrid-times">
              {day.length === 0 ? (
                <li style={{ color: "var(--navy-soft)" }}>
                  <span className="visually-hidden">{DAY_NAMES[dow]}: </span>Closed
                </li>
              ) : (
                day.map((r) => (
                  <li key={r.id}>
                    <span>
                      <span className="visually-hidden">{DAY_NAMES[dow]} </span>
                      {r.startTime.slice(0, 5)}–{r.endTime.slice(0, 5)}
                      {r.timezone !== "Europe/London" && <small> {r.timezone}</small>}
                    </span>
                    <RemoveRuleButton ruleId={r.id} />
                  </li>
                ))
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
