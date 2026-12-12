import { getCurrentActor } from "@/lib/session";
import { isStaff } from "@/lib/authz";
import { meetService } from "@/lib/meet/server";

/** Whether anyone is in this person's own waiting rooms. The back office asks while it's open. */
export async function GET() {
  const actor = await getCurrentActor();
  if (!actor || !isStaff(actor)) return Response.json({ error: "Not allowed." }, { status: 403 });
  try {
    return Response.json({ waiting: await meetService().waitingFor(actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[meet] waiting check failed", err instanceof Error ? err.name : "error");
    return Response.json({ waiting: [] });
  }
}
