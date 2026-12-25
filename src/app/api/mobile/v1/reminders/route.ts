import { setEmailReminders } from "@/app/actions/messages";
import { Problem, appClient, mobileRoute, sent } from "@/lib/mobile/api";

/** Emails about appointments and messages, on or off. */
export const POST = mobileRoute(async (request) => {
  await appClient();
  const { on } = await sent(request);
  if (typeof on !== "boolean") throw new Problem(400, "invalid", "Something went wrong. Please try again.");
  await setEmailReminders(on);
  return { status: "ok", message: "Saved." };
});
