import { failure } from "@/lib/meet/http";
import { currentCaller, meetService } from "@/lib/meet/server";

/** What this person may know about this meeting right now. The page asks every few seconds. */
export async function GET(_: Request, { params }: RouteContext<"/api/meet/[id]">) {
  const { id } = await params;
  try {
    return Response.json(await meetService().snapshot(id, await currentCaller(id)), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return failure(err);
  }
}
