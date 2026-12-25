import { requireClientAccess } from "@/lib/guard";
import { appClient, mobileRoute } from "@/lib/mobile/api";
import { listSharedDocuments } from "@/lib/queries/portal-documents";

/** What the practitioner has shared. The files themselves come from /api/documents/[id]. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  await requireClientAccess(clientId, { entity: "documents", action: "view", detail: "phone app" });
  return {
    documents: (await listSharedDocuments(clientId)).map((d) => ({
      id: d.id,
      name: d.filename,
      type: d.contentType,
      line: `${d.category} · ${d.uploadedAt.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" })}`,
    })),
  };
});
