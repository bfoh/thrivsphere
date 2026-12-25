import type { Metadata } from "next";
import { providerLabel } from "@/lib/meet/rules";
import { hasRoom, thrivMeetConfigured } from "@/lib/meet/server";
import Link from "next/link";
import { kindLabel } from "@/lib/allocation";
import { requireCapability } from "@/lib/guard";
import { Section, Empty } from "@/components/admin/RecordUI";
import { StatusButtons, MeetingRoomForm, ReassignForm, ReturnSessionButton } from "@/components/admin/AppointmentActions";
import { getDiary } from "@/lib/queries/staff-diary";
import { Badge, PageHeader, TableWrap, Tabs } from "@/components/admin/ui";
import { APPOINTMENT_STATUS } from "@/lib/staff-words";
import { clock, dayHeading, LDN, ukDate } from "@/lib/dashboard";

export const metadata: Metadata = { title: "Appointments", robots: { index: false, follow: false } };

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; layout?: string; week?: string }>;
}) {
  const actor = await requireCapability("appointment:manage:any", {
    entity: "appointments",
    action: "view",
    detail: "viewed appointments",
  });

  const sp = await searchParams;
  const mine = sp.view === "mine";
  const weekView = sp.layout === "week";
  const offset = Math.max(-104, Math.min(104, Number.parseInt(sp.week ?? "0", 10) || 0));
  // Split in the query rather than in render: a server component should not
  // branch on a clock reading taken mid-render.
  const cutoff = new Date();
  const { staff, withWhom, upcoming, days, week, inWeek, toClose, closed } = await getDiary(actor, {
    now: cutoff,
    mine,
    weekOffset: weekView ? offset : undefined,
  });

  const href = (o: { mine?: boolean; week?: boolean; offset?: number }) => {
    const q = new URLSearchParams();
    if (o.mine ?? mine) q.set("view", "mine");
    if (o.week ?? weekView) {
      q.set("layout", "week");
      const w = o.offset ?? offset;
      if (w) q.set("week", String(w));
    }
    const s = q.toString();
    return s ? `/admin/appointments?${s}` : "/admin/appointments";
  };

  return (
    <div className="adm-page">
      <PageHeader
        title="Appointments"
        description={`Times are UK time. ${upcoming.length} upcoming${mine ? " with you" : ""}.`}
        actions={
          <>
            <Tabs
              label="Layout"
              items={[
                { label: "Agenda", href: href({ week: false }), active: !weekView },
                { label: "Week", href: href({ week: true, offset: 0 }), active: weekView },
              ]}
            />
            <Tabs
              label="Whose appointments"
              items={[
                { label: "All", href: href({ mine: false }), active: !mine },
                { label: "Mine", href: href({ mine: true }), active: mine },
              ]}
            />
            <Link href="/admin/availability" className="pill pill-ghost" style={{ padding: "0 14px", minHeight: 38, fontSize: 13.5 }}>
              Manage availability
            </Link>
          </>
        }
      />

      {/*
        A session that has ended stays "scheduled" until someone says what
        happened, and until then it counts neither as attended nor missed —
        in sessions used, attendance or the reports. It used to drop into
        "Past & closed" with no way to close it.
      */}
      {toClose.length > 0 && (
        <Section id="to-close" title="To mark" subtitle={`${toClose.length} past ${toClose.length === 1 ? "session" : "sessions"} still marked as booked — say what happened`}>
          <ul className="adm-agenda">
            {toClose.map((a) => (
              <li key={a.id} className="adm-agenda-row">
                <div className="adm-agenda-time">
                  <strong>{a.startsAt.toLocaleDateString("en-GB", { timeZone: LDN, day: "numeric", month: "short" })}</strong>
                  <span>{clock(a.startsAt)}</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <ClientName a={a} />
                  <div className="adm-agenda-meta">
                    {kindLabel(a.kind)} · with {withWhom(a.practitionerId)}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginTop: 10 }}>
                    <StatusButtons appointmentId={a.id} />
                    {a.clientId && (
                      <Link
                        href={`/admin/clients/${a.clientId}/supervision/new?appointment=${a.id}`}
                        style={{ fontSize: 13, fontWeight: 700, color: "var(--teal-deep)", textDecoration: "none" }}
                      >
                        Supervision sheet
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {weekView ? (
        <Section
          title={`Week of ${week.from.toLocaleDateString("en-GB", { timeZone: LDN, day: "numeric", month: "long", year: "numeric" })}`}
          subtitle={`${inWeek.length} ${inWeek.length === 1 ? "appointment" : "appointments"}`}
        >
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            <Link href={href({ offset: offset - 1 })} className="pill pill-ghost" style={{ minHeight: 34, padding: "0 12px", fontSize: 13 }}>
              ← Previous week
            </Link>
            {offset !== 0 && (
              <Link href={href({ offset: 0 })} className="pill pill-ghost" style={{ minHeight: 34, padding: "0 12px", fontSize: 13 }}>
                This week
              </Link>
            )}
            <Link href={href({ offset: offset + 1 })} className="pill pill-ghost" style={{ minHeight: 34, padding: "0 12px", fontSize: 13 }}>
              Next week →
            </Link>
          </div>
          <div className="adm-week">
            {week.days.map((date) => {
              const items = inWeek.filter((a) => ukDate(a.startsAt) === date);
              const isToday = date === ukDate(cutoff);
              const noon = new Date(`${date}T12:00:00Z`);
              return (
                <div key={date} className="adm-week-day" data-today={isToday || undefined}>
                  <div className="adm-week-head">
                    <span>{noon.toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short" })}</span>
                    <strong>{noon.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })}</strong>
                  </div>
                  {items.length === 0 ? (
                    <p className="adm-week-none">—</p>
                  ) : (
                    items.map((a) => (
                      <Link
                        key={a.id}
                        href={a.clientId ? `/admin/clients/${a.clientId}` : "/admin/appointments"}
                        className="adm-week-item"
                        data-status={a.status}
                      >
                        <strong>{clock(a.startsAt)}</strong>
                        <span>{a.clientName ?? "Unknown client"}</span>
                        <small>
                          {kindLabel(a.kind)} · {withWhom(a.practitionerId)}
                          {a.status !== "scheduled" && ` · ${APPOINTMENT_STATUS[a.status]?.label ?? a.status}`}
                        </small>
                      </Link>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </Section>
      ) : (
        <Section title="Upcoming" subtitle={`${upcoming.length} booked`}>
          {upcoming.length === 0 ? (
            <Empty>Nothing booked.</Empty>
          ) : (
            days.map((day) => (
              <div key={day.date} className="adm-agenda-day">
                <h3 className="adm-agenda-heading">{dayHeading(day.date, cutoff)}</h3>
                <ul className="adm-agenda">
                  {day.items.map((a) => (
                    <li key={a.id} className="adm-agenda-row">
                      <div className="adm-agenda-time">
                        <strong>{clock(a.startsAt)}</strong>
                        <span>to {clock(a.endsAt)}</span>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <ClientName a={a} />
                        <div className="adm-agenda-meta">
                          {kindLabel(a.kind)} · with {withWhom(a.practitionerId)}
                          {hasRoom(a) ? a.provider !== "external_link" && ` · ${providerLabel(a.provider)}` : " · nowhere to meet yet"}
                        </div>
                        <details className="adm-manage">
                          <summary>Manage</summary>
                          <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 10 }}>
                            <StatusButtons appointmentId={a.id} />
                            <MeetingRoomForm appointmentId={a.id} provider={a.provider} hasLink={!!a.meetingLinkEncrypted} thrivMeet={thrivMeetConfigured()} />
                            {staff.length > 1 && (
                              <ReassignForm appointmentId={a.id} currentPractitionerId={a.practitionerId} staff={staff} />
                            )}
                          </div>
                        </details>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </Section>
      )}

      <Section title="Past & closed" subtitle={`${closed.length} shown, newest first`}>
        {closed.length === 0 ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <TableWrap>
            <table className="adm-table" data-stack>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Client</th>
                  <th scope="col">Session</th>
                  <th scope="col">With</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {closed.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 600, color: "var(--navy)" }}>
                      {a.startsAt.toLocaleDateString("en-GB", { timeZone: LDN, day: "numeric", month: "short", year: "numeric" })}, {clock(a.startsAt)}
                    </td>
                    <td data-label="Client">
                      {a.clientId ? (
                        <Link href={`/admin/clients/${a.clientId}`} style={{ fontWeight: 700, color: "var(--navy)", textDecoration: "none" }}>
                          {a.clientName}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Session">{kindLabel(a.kind)}</td>
                    <td data-label="With">{withWhom(a.practitionerId)}</td>
                    <td data-label="Outcome">
                      <Badge tone={APPOINTMENT_STATUS[a.status]?.tone ?? "neutral"}>{APPOINTMENT_STATUS[a.status]?.label ?? a.status.replace(/_/g, " ")}</Badge>
                      {a.chargedToPackage && (
                        <span style={{ display: "block", marginTop: 4, fontSize: 12, color: "var(--navy-soft)" }}>counted as used</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                        {a.chargedToPackage && <ReturnSessionButton appointmentId={a.id} />}
                        {/* Opens the session's existing sheet if there is one. */}
                        {a.clientId && a.status === "completed" && (
                          <Link
                            href={`/admin/clients/${a.clientId}/supervision/new?appointment=${a.id}`}
                            style={{ fontSize: 13, fontWeight: 700, color: "var(--teal-deep)", textDecoration: "none", whiteSpace: "nowrap" }}
                          >
                            Supervision sheet
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Section>
    </div>
  );
}

function ClientName({ a }: { a: { clientId: string | null; clientName: string | null } }) {
  return a.clientId ? (
    <Link href={`/admin/clients/${a.clientId}`} style={{ fontWeight: 700, color: "var(--navy)", textDecoration: "none" }}>
      {a.clientName}
    </Link>
  ) : (
    <span style={{ color: "var(--navy-soft)" }}>Unknown client</span>
  );
}
