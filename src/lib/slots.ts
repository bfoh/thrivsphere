import { addDays, formatZonedDate, zonedTimeToUtc } from "./time";

/**
 * Turning availability into bookable slots.
 *
 * Pure so the awkward parts — a holiday that blocks part of a day, an
 * appointment that half-overlaps a slot, a slot that falls inside the notice
 * period — can be asserted directly rather than discovered by a client being
 * offered a time that is already taken.
 */

export type AvailabilityRule = {
  dayOfWeek: number; // 0 = Sunday
  startTime: string; // "18:00" local to `timezone`
  endTime: string;
  timezone: string;
  active?: boolean;
};

export type AvailabilityException = {
  date: string; // "YYYY-MM-DD"
  blocked: boolean;
  startTime?: string | null;
  endTime?: string | null;
};

export type BusyPeriod = { startsAt: Date; endsAt: Date };

export type Slot = { startsAt: Date; endsAt: Date };

export type GenerateSlotsInput = {
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  /** Appointments already taking up time. Cancelled ones must not be passed. */
  busy: BusyPeriod[];
  /** First calendar date to offer, in the practitioner's zone. */
  fromDate: string;
  /** Number of days to offer from `fromDate`, inclusive. */
  days: number;
  durationMinutes: number;
  /**
   * Nothing in the weekly pattern may be booked sooner than this many hours from `now`. Extra
   * hours, opened by hand for one date, may be booked until they start (the owner's request,
   * 26 December 2026).
   */
  minimumNoticeHours?: number;
  now?: Date;
  timezone?: string;
};

const MINUTE = 60_000;

export function generateSlots({
  rules,
  exceptions,
  busy,
  fromDate,
  days,
  durationMinutes,
  minimumNoticeHours = 24,
  now = new Date(),
  timezone = "Europe/London",
}: GenerateSlotsInput): Slot[] {
  if (durationMinutes <= 0 || days <= 0) return [];

  const earliest = new Date(now.getTime() + minimumNoticeHours * 60 * MINUTE);
  const activeRules = rules.filter((r) => r.active !== false);
  const slots: Slot[] = [];

  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    const dayExceptions = exceptions.filter((e) => e.date === date);

    // A blanket block (no times) removes the whole day.
    if (dayExceptions.some((e) => e.blocked && !e.startTime)) continue;

    const zone = activeRules[0]?.timezone ?? timezone;
    const dow = dayOfWeekForDate(date, zone);

    // Windows come from the weekly pattern plus any one-off additions.
    const windows: { start: string; end: string; zone: string }[] = [
      ...activeRules
        .filter((r) => r.dayOfWeek === dow)
        .map((r) => ({ start: r.startTime, end: r.endTime, zone: r.timezone })),
      ...dayExceptions
        .filter((e) => !e.blocked && e.startTime && e.endTime)
        .map((e) => ({ start: e.startTime!, end: e.endTime!, zone })),
    ];

    // Hours opened by hand for this date need no notice.
    const openedByHand = joinOverlapping(
      dayExceptions
        .filter((e) => !e.blocked && e.startTime && e.endTime)
        .map((e) => ({ startsAt: zonedTimeToUtc(date, e.startTime!, zone), endsAt: zonedTimeToUtc(date, e.endTime!, zone) }))
    );

    // Partial blocks (a holiday afternoon) are subtracted as busy periods.
    const partialBlocks = dayExceptions
      .filter((e) => e.blocked && e.startTime && e.endTime)
      .map((e) => ({
        startsAt: zonedTimeToUtc(date, e.startTime!, zone),
        endsAt: zonedTimeToUtc(date, e.endTime!, zone),
      }));

    const stretches = joinOverlapping(
      windows.map((w) => ({ startsAt: zonedTimeToUtc(date, w.start, w.zone), endsAt: zonedTimeToUtc(date, w.end, w.zone) }))
    );
    for (const w of stretches) {
      for (
        let t = w.startsAt.getTime();
        t + durationMinutes * MINUTE <= w.endsAt.getTime();
        t += durationMinutes * MINUTE
      ) {
        const startsAt = new Date(t);
        const endsAt = new Date(t + durationMinutes * MINUTE);

        const noNotice = openedByHand.some((h) => startsAt >= h.startsAt && endsAt <= h.endsAt);
        if (startsAt < (noNotice ? now : earliest)) continue;
        if (overlapsAny(startsAt, endsAt, busy)) continue;
        if (overlapsAny(startsAt, endsAt, partialBlocks)) continue;

        slots.push({ startsAt, endsAt });
      }
    }
  }

  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/**
 * Hours that overlap count as one stretch. Taken apart, 10:00-23:00 and
 * 18:00-21:00 would each start their own run of sessions, and clients would be
 * offered 18:00 and 18:20 for one practitioner. Hours that only touch stay
 * apart, so each still begins on its own start time.
 */
function joinOverlapping(periods: BusyPeriod[]): BusyPeriod[] {
  const joined: BusyPeriod[] = [];
  for (const p of periods.filter((x) => x.endsAt > x.startsAt).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const last = joined.at(-1);
    if (last && p.startsAt < last.endsAt) {
      if (p.endsAt > last.endsAt) last.endsAt = p.endsAt;
    } else joined.push({ ...p });
  }
  return joined;
}

/** Half-open comparison: a slot ending exactly when another starts is free. */
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function overlapsAny(start: Date, end: Date, periods: BusyPeriod[]): boolean {
  return periods.some((p) => overlaps(start, end, p.startsAt, p.endsAt));
}

function dayOfWeekForDate(date: string, zone: string): number {
  // Midday avoids any chance of a DST shift moving the date.
  const noon = zonedTimeToUtc(date, "12:00", zone);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(noon);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

export { formatZonedDate };
