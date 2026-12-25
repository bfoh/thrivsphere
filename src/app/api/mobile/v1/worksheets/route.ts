import { fmtDate } from "@/components/forms/format";
import { getTemplate } from "@/lib/forms/registry";
import { appClient, mobileRoute } from "@/lib/mobile/api";
import { listMyWorksheets } from "@/lib/queries/worksheets";
import { CLIENT_WORKSHEET_STATUS } from "@/lib/worksheet-words";

/** The client's worksheets, as on /portal/worksheets. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  return {
    worksheets: (await listMyWorksheets(clientId)).map((r) => ({
      id: r.id,
      title: getTemplate(r.templateKey, r.templateVersion)?.title ?? "Worksheet",
      note: r.note,
      open: r.status === "assigned" || r.status === "in_progress",
      line: `${CLIENT_WORKSHEET_STATUS[r.status] ?? r.status} · set ${fmtDate(r.assignedAt)}`,
    })),
  };
});
