import { cookies } from "next/headers";
import { rateLimited } from "@/lib/rate-limit";
import { fromOurApp, sameOrigin } from "@/lib/route-guard";
import { PER_MINUTE, REQUESTS, failure, isRequest } from "@/lib/meet/http";
import { currentCaller, guestCookie, meetService } from "@/lib/meet/server";
import type { z } from "zod";

const no = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const ok = (body: object = { ok: true }) => Response.json(body, { headers: { "Cache-Control": "no-store" } });

/**
 * Everything the meeting page asks the server to do.
 *
 * One door, so every request gets the same checks in the same order: from our
 * own pages or phone app, not too many, the right shape. Who may do it is the service's
 * decision, made afresh each time.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/meet/[id]/[action]">) {
  const { id, action } = await params;
  if (!isRequest(action)) return no(404, "Not found.");
  if (!sameOrigin(request) && !fromOurApp(request)) return no(403, "Not allowed.");
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (rateLimited(`meet:${action}:${id}:${ip}`, PER_MINUTE[action] ?? 60, 60_000)) return no(429, "Too many tries. Please wait a moment.");

  const parsed = REQUESTS[action].safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no(400, "That request wasn't complete.");

  try {
    const meet = meetService();
    const caller = await currentCaller(id);
    const data = <K extends keyof typeof REQUESTS>(_: K) => parsed.data as z.output<(typeof REQUESTS)[K]>;

    switch (action) {
      case "claim": {
        const { guestSecret } = await meet.claim(id, caller, data("claim").token);
        if (guestSecret) {
          (await cookies()).set(guestCookie(id), guestSecret, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            path: "/",
            maxAge: 86_400,
          });
        }
        return ok();
      }
      case "enter":
        return ok(await meet.enter(id, caller));
      case "pass":
        return ok(await meet.credentials(id, caller));
      case "sync":
        return ok(await meet.sync(id, caller, data("sync")));
      case "ice":
        return ok(await meet.renewIce(id, caller, data("ice").connection));
      case "move":
        return ok(await meet.switchEngine(id, caller, data("move").version));
      case "trouble":
        await meet.trouble(id, caller, data("trouble"));
        return ok();
      case "backup":
        return ok(await meet.backupRoom(id, caller));
      case "leave":
        await meet.leave(id, caller);
        return ok();
      case "hand":
        await meet.hand(id, caller, data("hand").up);
        return ok();
      case "checkin":
        await meet.checkin(id, caller, data("checkin"));
        return ok();
      case "feedback":
        await meet.feedback(id, caller, data("feedback"));
        return ok();
      case "report":
        await meet.report(id, caller, data("report"));
        return ok();
      case "notes":
        return ok(await meet.saveNotes(id, caller, data("notes")));
      case "file":
        return ok(await meet.fileNotes(id, caller, data("file")));
      case "host": {
        const h = data("host");
        switch (h.do) {
          case "admit": await meet.admit(id, caller, h.id); break;
          case "reject": await meet.reject(id, caller, h.id); break;
          case "remove": await meet.remove(id, caller, h.id); break;
          case "mute": await meet.mute(id, caller, h.id, h.source); break;
          case "ask": await meet.askUnmute(id, caller, h.id, h.source); break;
          case "lower_hand": await meet.lowerHand(id, caller, h.id); break;
          case "permit": await meet.permit(id, caller, h); break;
          case "lock": await meet.lock(id, caller, h.on); break;
          case "invite": return ok(await meet.invite(id, caller, h.name));
          case "uninvite": await meet.uninvite(id, caller, h.id); break;
          case "cohost": await meet.cohost(id, caller, h.id, h.on); break;
          case "extend": await meet.extend(id, caller, h.minutes); break;
          case "end": await meet.end(id, caller); break;
          case "reopen": await meet.reopen(id, caller); break;
        }
        // The fresh picture straight away, so the button's effect shows at once.
        return ok(await meet.snapshot(id, caller));
      }
    }
  } catch (err) {
    return failure(err);
  }
}

/** The practitioner's private panel. Kept apart from the page's own data on purpose. */
export async function GET(_: Request, { params }: RouteContext<"/api/meet/[id]/[action]">) {
  const { id, action } = await params;
  if (action !== "notes") return no(404, "Not found.");
  try {
    return ok(await meetService().privatePanel(id, await currentCaller(id)));
  } catch (err) {
    return failure(err);
  }
}
