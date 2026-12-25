import "server-only";

import { asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { enquiries, enquiryEvents, leadAttributions, users } from "@/db/schema";
import { OPEN_STATUSES } from "@/lib/enquiry-rules";
import { requireCapability } from "@/lib/guard";
import { getActiveStaff, getBookablePractitioners } from "@/lib/queries/availability";

/** The enquiry and callback queue, for the website and the phone app. Looking at it is logged. */
export async function listEnquiries(showAll: boolean) {
  await requireCapability("enquiry:manage", { entity: "enquiries", action: "view", detail: "viewed the enquiry queue" });
  const assignee = alias(users, "assignee");
  return getDb()
    .select({
      id: enquiries.id,
      reference: enquiries.reference,
      category: enquiries.category,
      name: enquiries.name,
      status: enquiries.status,
      createdAt: enquiries.createdAt,
      clientId: enquiries.clientId,
      assigneeName: assignee.displayName,
      assigneeEmail: assignee.email,
    })
    .from(enquiries)
    .leftJoin(assignee, eq(assignee.id, enquiries.assignedTo))
    .where(showAll ? undefined : inArray(enquiries.status, [...OPEN_STATUSES]))
    .orderBy(desc(enquiries.createdAt))
    .limit(200);
}

/** One enquiry and everything done about it. Opening it is logged. */
export async function getEnquiry(id: string) {
  await requireCapability("enquiry:manage", { entity: "enquiries", entityId: id, action: "view", detail: "opened an enquiry" });
  const db = getDb();
  const [[enquiry], history, staff, bookable, [attribution]] = await Promise.all([
    db.select().from(enquiries).where(eq(enquiries.id, id)).limit(1),
    db
      .select({
        id: enquiryEvents.id,
        kind: enquiryEvents.kind,
        detail: enquiryEvents.detail,
        createdAt: enquiryEvents.createdAt,
        actorName: users.displayName,
        actorEmail: users.email,
      })
      .from(enquiryEvents)
      .leftJoin(users, eq(users.id, enquiryEvents.actorId))
      .where(eq(enquiryEvents.enquiryId, id))
      .orderBy(asc(enquiryEvents.createdAt)),
    getActiveStaff(),
    getBookablePractitioners(),
    db.select().from(leadAttributions).where(eq(leadAttributions.enquiryId, id)).limit(1),
  ]);
  if (!enquiry) return null;
  const callback = enquiry.category === "callback";
  return {
    enquiry,
    history,
    attribution,
    callback,
    /** Only these are about booking a consultation. */
    bookable: callback || enquiry.category === "individual",
    staff: staff.map((s) => ({ id: s.id, name: s.name })),
    practitioners: bookable.filter((p) => p.displayName).map((p) => ({ id: p.id, name: p.displayName! })),
  };
}
