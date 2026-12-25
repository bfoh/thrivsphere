import { auth } from "@clerk/nextjs/server";
import { Problem, appActor, mobileRoute, sent } from "@/lib/mobile/api";
import { forgetPhone, isPushToken, rememberPhone } from "@/lib/push";

/** Notifications on this phone, on or off, for clients and staff alike. */
export const POST = mobileRoute(async (request) => {
  const actor = await appActor();
  const { token, on } = await sent(request);
  if (!isPushToken(token) || typeof on !== "boolean") throw new Problem(400, "invalid", "Something went wrong. Please try again.");
  if (on) await rememberPhone(actor.userId, token, (await auth()).sessionId ?? null);
  else await forgetPhone(actor.userId, token);
  return { status: "ok" };
});
