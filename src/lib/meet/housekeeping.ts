import "server-only";

import { getDb } from "@/db";
import { brand } from "@/data/site";
import { sendEmail } from "@/lib/email";
import { relayAllowance, videoAllowance } from "@/lib/email-templates";
import { meetService, thrivMeetConfigured } from "./server";
import { sendUsageWarnings } from "./usage-store";

/** The hourly part of ThrivMeet. Never throws: reminders to clients come first. */
export async function meetingHousekeeping(now: Date): Promise<{ closed: number; warned: number | null }> {
  let closed = 0;
  let warned: number | null = null;
  try {
    ({ closed } = await meetService().sweep());
  } catch (err) {
    console.error("[cron] meeting sweep failed", err instanceof Error ? err.name : "error");
  }
  if (!thrivMeetConfigured()) return { closed, warned };
  try {
    warned = await sendUsageWarnings(getDb(), now, async ({ percent, of, usage, direct, settings }) => {
      const email =
        of === "relay"
          ? relayAllowance({ percent, gb: direct.relayGb, includedGb: settings.relayIncludedGb, fallbackAt: settings.fallbackAt })
          : videoAllowance({ percent, minutes: usage.minutes, includedMinutes: settings.includedMinutes, gb: usage.gb, includedGb: settings.includedGb, fallbackAt: settings.fallbackAt });
      const sent = await sendEmail({ to: process.env.ENQUIRY_TO_EMAIL ?? brand.email, subject: email.subject, text: email.text, html: email.html });
      if (!sent.ok) console.error("[cron] video allowance email not sent:", sent.reason);
      return sent.ok;
    });
  } catch (err) {
    console.error("[cron] video allowance check failed", err instanceof Error ? err.name : "error");
  }
  return { closed, warned };
}
