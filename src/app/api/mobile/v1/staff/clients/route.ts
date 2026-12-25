import { appActor, mobileRoute, sent } from "@/lib/mobile/api";
import { listClients } from "@/lib/queries/clients";
import { statusWords } from "@/lib/staff-words";

const list = async (search?: string) => ({
  status: "ok",
  clients: (await listClients(search)).map((c) => ({ id: c.id, name: c.preferredName, status: statusWords(c.status), flagged: c.flagged, concerns: c.openConcerns })),
});

/** The client list, newest first, as on /admin/clients. */
export const GET = mobileRoute(async () => {
  await appActor();
  return list();
});

/** A search. Sent, not put in the address, because it is somebody's name and addresses are kept in logs. */
export const POST = mobileRoute(async (request) => {
  await appActor();
  const { search } = await sent(request);
  return list(typeof search === "string" ? search.trim().slice(0, 100) : "");
});
