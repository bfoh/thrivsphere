import { and, eq, inArray } from "drizzle-orm";
import { users } from "@/db/schema";
import { STAFF_ROLES, can } from "@/lib/authz";
import { aiTeamOpenTo } from "./config";
import type { Db } from "./context";

/**
 * What staff are told by email about the AI team, at once: an AI employee was hired, switched on
 * or changed. The email says who did it and what changed, in words written by code, with a link.
 * It carries nothing an AI employee wrote and nothing from a task.
 */

export type StaffNotice = {
  /** The AI employee, by its own name, and where its page is. */
  employee: { id: string; name: string };
  /** The first name of the person who did it. */
  by: string;
  /** What they did: "hired", "switched on" or "changed". */
  did: "hired" | "switched on" | "changed";
  /** What changed, one line each. */
  lines: string[];
  /** The lines among them that give the AI employee more reach. */
  widened: string[];
  /** Why, in the person's words, when the form asked. */
  reason?: string;
  /** The change waits for its saved tests before it comes into use. */
  testing?: boolean;
  /** While it waits: the lines that are about its own record, which changed at once. */
  atOnce?: string[];
};

type Send = (email: { to: string; subject: string; text: string }) => Promise<{ ok: boolean }>;

/** The email itself. Pure, so the wording can be tested. */
export function staffNoticeEmail(notice: StaffNotice, siteUrl: string): { subject: string; text: string } {
  const { employee, by, did } = notice;
  const more = notice.widened.length > 0;
  const subject = did === "changed" ? `AI team: ${employee.name} was changed${more ? " and has more reach" : ""}` : `AI team: ${employee.name} was ${did}`;
  const rest = notice.lines.filter((line) => !notice.widened.includes(line));
  const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");
  const text = [
    `${by} ${did} the AI employee ${employee.name}.`,
    !notice.testing
      ? ""
      : notice.atOnce?.length
        ? `The change comes into use once its saved tests pass, apart from what is on its own record. A test does not check that, so it changed at once:\n${list(notice.atOnce)}`
        : "The change comes into use once its saved tests pass. Until then nothing about it is different.",
    more ? `This gives it more reach:\n${list(notice.widened)}` : "",
    rest.length ? `${more ? "Also changed" : "What changed"}:\n${list(rest)}` : "",
    notice.reason ? `Why: ${notice.reason}` : "",
    `See it, and its history, here:\n${siteUrl}/admin/ai-team/employees/${employee.id}`,
    "You are getting this because you can use the AI team in the back office.",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { subject, text };
}

/** The staff who can use the AI team: every active member the access rules let in, and the area is open to. */
export async function aiTeamStaff(db: Db, openTo: (userId: string) => boolean = aiTeamOpenTo) {
  const roles = STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, "aiteam:view"));
  const staff = await db.select({ id: users.id, email: users.email }).from(users).where(and(inArray(users.role, roles), eq(users.status, "active")));
  return staff.filter((person) => person.email && openTo(person.id));
}

/**
 * Tell the staff. One failed send does not stop the others, and none of it is allowed to undo
 * the change that was made: it returns how many were sent.
 */
export async function tellStaff(deps: { db: Db; send: Send; siteUrl: string; openTo?: (userId: string) => boolean }, notice: StaffNotice): Promise<number> {
  const email = staffNoticeEmail(notice, deps.siteUrl);
  const staff = await aiTeamStaff(deps.db, deps.openTo);
  const sent = await Promise.all(staff.map((person) => deps.send({ to: person.email, ...email }).then((r) => r.ok, () => false)));
  return sent.filter(Boolean).length;
}
