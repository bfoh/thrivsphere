import { and, asc, count, eq, gt, gte, isNotNull, lt, sql, type AnyColumn } from "drizzle-orm";
import { z } from "zod";
import { aiTaskContent, aiUsage, appointments, blogPosts, clients, enquiries, orders, users } from "@/db/schema";
import { can, type Actor } from "@/lib/authz";
import { displayPrice } from "@/lib/money";
import type { Db } from "../context";
import { TOTALS_KEPT, type Figures } from "../reports";
import { retention } from "../rules";
import { dollars } from "../words";
import { defineTool } from "./types";

/**
 * The business's totals and counts, for the report writer.
 *
 * A fixed set of queries, written here. Each gives one figure for the whole service: never a
 * figure about one person or one practitioner, and nothing that names anyone. The counts are
 * made the way the Reports page makes them, over the same calendar months, so a figure in a
 * summary can be checked against that page.
 *
 * What is handed over is what the person who gave the task may see for themselves: the counts
 * with `report:read`, income with `revenue:read`, what AI has cost with `analytics:read`.
 */

type Month = { from: Date; to: Date; ym: string; label: string };

/** A calendar month, counted back from this one. The same months the Reports page uses. */
function monthBack(now: Date, monthsAgo: number): Month {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  return { from, to, ym: from.toISOString().slice(0, 7), label: from.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) };
}

const whole = (n: number) => n.toLocaleString("en-GB");
const monthOf = (col: AnyColumn) => sql<string>`to_char(date_trunc('month', ${col} at time zone 'UTC'), 'YYYY-MM')`;

/** One figure for each month, from one grouped query. A month with nothing in it counts as nought. */
function byMonth<T extends { month: string }>(rows: T[]): (ym: string) => T | undefined {
  const map = new Map(rows.map((r) => [r.month, r]));
  return (ym) => map.get(ym);
}

/** How one month's figure stands against the month before, in words. */
function against(now: number, before: number, than: string, show: (n: number) => string, fewer: string): string {
  if (now === before) return `the same as in ${than}`;
  return `${show(Math.abs(now - before))} ${now > before ? "more" : fewer} than in ${than}`;
}

/** What the person who gave a task may be shown. */
export type TotalsAccess = { counts: boolean; money: boolean; aiCost: boolean };
export const totalsAccess = (actor: Actor | null): TotalsAccess => ({ counts: can(actor, "report:read"), money: can(actor, "revenue:read"), aiCost: can(actor, "analytics:read") });

/**
 * The totals, each under the reference a summary uses for it. Three calendar months: this one so
 * far, the last one, and the one before it.
 */
export async function businessTotals(db: Db, now: Date, access: TotalsAccess): Promise<Figures> {
  const months = [monthBack(now, 0), monthBack(now, 1), monthBack(now, 2)];
  const [current, last, before] = months;
  // Half-open [from, to), as on the Reports page, so nothing is counted in two months.
  const span = (col: AnyColumn) => and(gte(col, before.from), lt(col, current.to));
  const today = now.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });

  const figures: Figures = {
    "period.today": { value: today, label: "Today's date", source: "The calendar, UK time." },
    "period.this.label": { value: current.label, label: "This month, which is not over yet", source: "The calendar." },
    "period.last.label": { value: last.label, label: "Last month", source: "The calendar." },
    "period.before.label": { value: before.label, label: "The month before last", source: "The calendar." },
  };
  const soFar = (m: Month) => (m === current ? `${m.label}, so far` : m.label);
  const upTo = (m: Month) => (m === current ? ` Counted up to ${today}.` : "");

  if (access.counts) {
    const [sessionRows, clientRows, enquiryRows, postRows, active, upcoming] = await Promise.all([
      db
        .select({
          month: monthOf(appointments.startsAt),
          booked: sql<number>`count(*) filter (where ${appointments.status} <> 'pending_payment')`.mapWith(Number),
          delivered: sql<number>`count(*) filter (where ${appointments.status} = 'completed')`.mapWith(Number),
          cancelled: sql<number>`count(*) filter (where ${appointments.status} in ('cancelled_by_client','cancelled_by_service'))`.mapWith(Number),
          missed: sql<number>`count(*) filter (where ${appointments.status} = 'no_show')`.mapWith(Number),
        })
        .from(appointments)
        .where(span(appointments.startsAt))
        .groupBy(monthOf(appointments.startsAt)),
      db.select({ month: monthOf(clients.createdAt), n: count() }).from(clients).where(span(clients.createdAt)).groupBy(monthOf(clients.createdAt)),
      db.select({ month: monthOf(enquiries.createdAt), n: count() }).from(enquiries).where(span(enquiries.createdAt)).groupBy(monthOf(enquiries.createdAt)),
      db
        .select({ month: monthOf(blogPosts.publishedAt), n: count() })
        .from(blogPosts)
        .where(and(isNotNull(blogPosts.publishedVersionId), span(blogPosts.publishedAt)))
        .groupBy(monthOf(blogPosts.publishedAt)),
      db.select({ n: count() }).from(clients).where(eq(clients.status, "active")),
      db.select({ n: count() }).from(appointments).where(and(eq(appointments.status, "scheduled"), gt(appointments.startsAt, now))),
    ]);
    const sessions = byMonth(sessionRows);
    const newClients = byMonth(clientRows);
    const newEnquiries = byMonth(enquiryRows);
    const posts = byMonth(postRows);

    figures["clients.active.now"] = { value: whole(active[0]?.n ?? 0), label: "Active clients now", source: `Client records with the status "active" on ${today}.` };
    figures["sessions.upcoming.now"] = { value: whole(upcoming[0]?.n ?? 0), label: "Sessions booked and still to come", source: `Appointments marked as booked that start after ${today}.` };

    const counted = (m: Month) => {
      const s = sessions(m.ym);
      return {
        "clients.new": { n: newClients(m.ym)?.n ?? 0, label: "New clients", source: `Client records created in ${m.label}.` },
        "enquiries.new": { n: newEnquiries(m.ym)?.n ?? 0, label: "New enquiries", source: `Enquiries received in ${m.label}.` },
        "sessions.booked": { n: s?.booked ?? 0, label: "Sessions booked", source: `Appointments starting in ${m.label}, leaving out any still waiting for payment.` },
        "sessions.delivered": { n: s?.delivered ?? 0, label: "Sessions delivered", source: `Appointments starting in ${m.label} that are marked as completed.` },
        "sessions.cancelled": { n: s?.cancelled ?? 0, label: "Cancellations", source: `Appointments starting in ${m.label} that were cancelled, by the client or by the service.` },
        "sessions.missed": { n: s?.missed ?? 0, label: "Sessions not attended", source: `Appointments starting in ${m.label} that are marked as not attended.` },
        "blog.published": { n: posts(m.ym)?.n ?? 0, label: "Blog posts published", source: `Posts on the blog now that were published in ${m.label}.` },
      };
    };
    for (const m of months) {
      const c = counted(m);
      for (const [key, f] of Object.entries(c)) figures[`${key}.${m.ym}`] = { value: whole(f.n), label: `${f.label}, ${soFar(m)}`, source: `${f.source}${upTo(m)}` };
      // Attendance leaves cancellations out: someone who gave notice did not fail to attend.
      const attendable = c["sessions.delivered"].n + c["sessions.missed"].n;
      if (attendable > 0) {
        figures[`sessions.attendance.${m.ym}`] = {
          value: `${Math.round((c["sessions.delivered"].n / attendable) * 100)}%`,
          label: `Attendance rate, ${soFar(m)}`,
          source: `Sessions delivered in ${m.label} as a share of those delivered or not attended. Cancellations are left out.${upTo(m)}`,
        };
      }
    }
    // The last full month against the one before it. This month is not over, so it is compared with nothing.
    const [was, earlier] = [counted(last), counted(before)];
    for (const key of ["clients.new", "enquiries.new", "sessions.booked", "sessions.delivered", "sessions.cancelled", "sessions.missed"] as const) {
      figures[`${key}.${last.ym}.change`] = {
        value: against(was[key].n, earlier[key].n, before.label, whole, "fewer"),
        label: `${was[key].label}: ${last.label} against ${before.label}`,
        source: "Worked out by the system from the two monthly figures.",
      };
    }
  }

  if (access.money) {
    const rows = await db
      .select({ month: monthOf(orders.createdAt), pence: sql<number>`coalesce(sum(${orders.amountPence}), 0)`.mapWith(Number) })
      .from(orders)
      .where(and(eq(orders.status, "paid"), span(orders.createdAt)))
      .groupBy(monthOf(orders.createdAt));
    const income = byMonth(rows);
    for (const m of months) figures[`income.paid.${m.ym}`] = { value: displayPrice(income(m.ym)?.pence ?? 0), label: `Income, ${soFar(m)}`, source: `Paid orders made in ${m.label}.${upTo(m)}` };
    figures[`income.paid.${last.ym}.change`] = {
      value: against(income(last.ym)?.pence ?? 0, income(before.ym)?.pence ?? 0, before.label, displayPrice, "less"),
      label: `Income: ${last.label} against ${before.label}`,
      source: "Worked out by the system from the two monthly figures.",
    };
  }

  if (access.aiCost) {
    const rows = await db
      .select({ month: monthOf(aiUsage.createdAt), micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
      .from(aiUsage)
      .where(span(aiUsage.createdAt))
      .groupBy(monthOf(aiUsage.createdAt));
    const cost = byMonth(rows);
    for (const m of months) {
      figures[`ai.cost.${m.ym}`] = { value: dollars(Math.round(Number(cost(m.ym)?.micro ?? 0) / 10_000) / 100), label: `What AI has cost, ${soFar(m)}`, source: `The AI cost ledger for ${m.label}, in US dollars: every AI feature, the AI team included.${upTo(m)}` };
    }
  }
  return figures;
}

/** Every total the task has been handed. One handed over twice counts as it was handed over last. */
export async function totalsHanded(db: Db, taskId: string): Promise<Figures> {
  const rows = await db
    .select({ body: aiTaskContent.body })
    .from(aiTaskContent)
    .where(and(eq(aiTaskContent.taskId, taskId), eq(aiTaskContent.kind, TOTALS_KEPT)))
    .orderBy(asc(aiTaskContent.createdAt), asc(aiTaskContent.id));
  const out: Figures = {};
  for (const row of rows) {
    try {
      const kept = JSON.parse(row.body) as Figures | null;
      for (const [key, f] of Object.entries(kept ?? {})) if (f && typeof f.value === "string" && typeof f.label === "string" && typeof f.source === "string") out[key] = { value: f.value, label: f.label, source: f.source };
    } catch {
      // A row that cannot be read vouches for nothing.
    }
  }
  return out;
}

/** The totals as an AI employee is given them: one line for each, with the reference to write. */
export function totalsText(figures: Figures, access: TotalsAccess): string {
  const left: string[] = [];
  if (!access.counts) left.push("the counts of clients, sessions and enquiries");
  if (!access.money) left.push("income");
  if (!access.aiCost) left.push("what AI has cost");
  return [
    "The business totals you may use. Each line gives a reference, the value the system will put in its place, and what it counts.",
    "Write a figure, a month or a date only as its reference, in double curly brackets, exactly as given here. Never type the value yourself.",
    "",
    ...Object.entries(figures).map(([key, f]) => `{{${key}}} = ${f.value} (${f.label})`),
    ...(left.length ? ["", `Not included, because the person who gave this task does not see them: ${left.join(", ")}. Do not estimate them.`] : []),
    "",
    "These are totals for the whole service. There is no figure for any one person, and you should not ask for one.",
  ].join("\n");
}

/** The fixed totals, handed over for a summary and kept with the task so the summary can be checked against them. */
export const getBusinessTotals = defineTool({
  key: "get_business_totals",
  label: "Read the business totals",
  did: "Read the business totals.",
  explains: "Lets it read totals and counts for the whole service: clients, sessions, enquiries and, for someone who may see them, income. Never a figure about one person or one practitioner, and nothing that names anyone.",
  description:
    "Returns the service's totals and counts for this month, last month and the month before, each with the reference to write in a summary. " +
    "They are totals for the whole service: there is nothing about any one person. Use only these figures, and only by their references.",
  input: z.object({}),
  reads: ["business_totals"],
  changes: "nothing",
  loosest: "auto",
  forSetter: true,
  limitPerTask: 2,
  async run({ db, now, task }) {
    // What is handed over is what the person who gave the task may see for themselves, as things stand now.
    const [giver] = task.setBy ? await db.select({ id: users.id, role: users.role, status: users.status }).from(users).where(eq(users.id, task.setBy)).limit(1) : [];
    const access = totalsAccess(giver ? { userId: giver.id, role: giver.role, status: giver.status } : null);
    if (!access.counts && !access.money && !access.aiCost) {
      return { ok: false, code: "no_access", text: "No totals were handed over: the person who gave this task may not see them. Do not estimate any. Say so when you finish." };
    }
    const figures = await businessTotals(db, now(), access);
    await db.insert(aiTaskContent).values({ taskId: task.id, kind: TOTALS_KEPT, body: JSON.stringify(figures), purgeAfter: retention(now()).contentPurgeAfter, createdAt: now() });
    return { ok: true, text: totalsText(figures, access) };
  },
});
