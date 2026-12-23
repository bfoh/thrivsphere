import { auditLog } from "@/db/schema";
import type { Db } from "./context";

export type AiAuditEntry = {
  aiEmployeeId: string;
  action: "view" | "create" | "update" | "permission_denied";
  /** Table name of the record touched, e.g. "ai_tasks". */
  entity: string;
  entityId?: string | null;
  /** Written by code from fixed words. Never text the model wrote. */
  detail: string;
  /** The person who approved it, where a person had to. */
  approvedBy?: string | null;
};

/**
 * Write an audit row for something an AI employee did.
 *
 * An AI employee is not a person: the row has no `actor_id`, so its actions never appear under
 * anyone's name, and it carries `ai_employee_id` instead. There is no request behind it, so no
 * address or browser is recorded. Like `recordAudit`, it never throws.
 */
export async function recordAiAudit(db: Db, entry: AiAuditEntry): Promise<void> {
  try {
    await db.insert(auditLog).values({
      actorId: null,
      aiEmployeeId: entry.aiEmployeeId,
      approvedBy: entry.approvedBy ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      detail: entry.detail,
    });
  } catch (err) {
    console.error("[ai-team] failed to write audit row", { action: entry.action, entity: entry.entity, entityId: entry.entityId, err });
  }
}
