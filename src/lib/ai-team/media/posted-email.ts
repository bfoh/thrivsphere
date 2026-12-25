import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { users } from "@/db/schema";
import { STAFF_ROLES, can } from "@/lib/authz";
import { sendEmail } from "@/lib/email";
import { videoPosted } from "@/lib/email-templates";
import type { Db } from "../context";
import { PLATFORM_NAME } from "./platforms/types";
import type { PostedNotice } from "./posting";

/** Email everyone who runs the AI team that a video went out, or did not: a post nobody expected is then noticed the same day. */
export async function tellStaffOfPost(db: Db, notice: PostedNotice): Promise<void> {
  const roles = STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, "aiteam:view"));
  const people = await db.select({ email: users.email }).from(users).where(and(inArray(users.role, roles), eq(users.status, "active")));
  const mail = videoPosted({ videoId: notice.postId, title: notice.title, platform: PLATFORM_NAME[notice.platform], outcome: notice.outcome, url: notice.url, approvedBy: notice.approvedBy });
  for (const { email } of people) {
    const sent = await sendEmail({ to: email, subject: mail.subject, text: mail.text, html: mail.html });
    if (!sent.ok) console.error("[ai-team] could not email staff about a post", { postId: notice.postId, reason: sent.reason });
  }
}
