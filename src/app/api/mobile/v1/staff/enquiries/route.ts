import { OPEN_STATUSES, categoryLabel, statusLabel } from "@/lib/enquiry-rules";
import { appActor, mobileRoute } from "@/lib/mobile/api";
import { listEnquiries } from "@/lib/queries/staff-enquiries";
import { dated } from "@/lib/staff-words";

/** The enquiry queue, as on /admin/enquiries. */
export const GET = mobileRoute(async (request) => {
  await appActor();
  const rows = await listEnquiries(new URL(request.url).searchParams.get("show") === "all");
  return {
    enquiries: rows.map((e) => ({
      id: e.id,
      reference: e.reference,
      name: e.name,
      about: categoryLabel(e.category),
      status: statusLabel(e.status),
      isNew: e.status === "new",
      open: (OPEN_STATUSES as readonly string[]).includes(e.status),
      received: dated(e.createdAt),
      with: e.assigneeName || e.assigneeEmail || null,
      existing: !!e.clientId,
    })),
  };
});
