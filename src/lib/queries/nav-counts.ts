import { count, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { enquiries, safeguardingConcerns, worksheetAssignments } from "@/db/schema";
import { can, type Actor } from "@/lib/authz";
import { listMailboxes } from "@/lib/mail/mailboxes";
import { readStates } from "@/lib/mail/state";

export type NavCount = { count: number; tone?: "danger" };

/**
 * Waiting work shown beside the sidebar's entries, keyed by href.
 *
 * Totals only, and only for queues the person can open, so the menu never
 * hints at a queue they have no access to. The same totals as the dashboard.
 */
export async function navCounts(actor: Actor): Promise<Record<string, NavCount>> {
  const db = getDb();
  const zero = Promise.resolve([{ n: 0 }]);
  const [[newEnquiries], [openConcerns], [toReview], unreadMail] = await Promise.all([
    can(actor, "enquiry:manage")
      ? db.select({ n: count() }).from(enquiries).where(eq(enquiries.status, "new"))
      : zero,
    can(actor, "safeguarding:read")
      ? db.select({ n: count() }).from(safeguardingConcerns).where(ne(safeguardingConcerns.status, "closed"))
      : zero,
    can(actor, "worksheet:manage")
      ? db.select({ n: count() }).from(worksheetAssignments).where(eq(worksheetAssignments.status, "submitted"))
      : zero,
    can(actor, "mail:use") ? unreadMailFor(actor) : 0,
  ]);
  return {
    "/admin/enquiries": { count: newEnquiries.n },
    "/admin/safeguarding": { count: openConcerns.n, tone: "danger" },
    "/admin/resources": { count: toReview.n },
    "/admin/mail": { count: unreadMail },
  };
}

/**
 * Unread email across the mailboxes this person may open, from the totals kept
 * here. A problem with mail must never take the rest of the back office down.
 */
async function unreadMailFor(actor: Actor): Promise<number> {
  try {
    const { mailboxes } = await listMailboxes(getDb(), actor);
    const states = await readStates(getDb(), mailboxes.map((m) => m.address));
    return mailboxes.reduce((n, m) => n + (states.get(m.address)?.unread ?? 0), 0);
  } catch (err) {
    console.error("[mail] unread total", err instanceof Error ? err.name : "error");
    return 0;
  }
}
