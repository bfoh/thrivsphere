import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { pricePlans, services } from "@/db/schema";
import { introChat } from "@/data/site";
import { displayPrice } from "@/lib/money";
import { lessonsRead } from "../training/compile";
import { defineTool } from "./types";

/**
 * The services and prices as the public website shows them, read from the same tables. An AI
 * employee is given these so that it never has to remember, or guess, a name or a price.
 */
export const getServiceFacts = defineTool({
  key: "get_service_facts",
  label: "Read the services and prices",
  did: "Read the services and prices.",
  explains: "Lets it read the services and prices as the website shows them, so it never guesses one.",
  description: "Returns ThriveSphere's services and current prices, exactly as the public website shows them. Use these and no others. Never state a price or a service that is not listed here.",
  input: z.object({}),
  reads: ["service_facts"],
  knows: "Service names and prices",
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 2,
  async run({ db, version }) {
    const [offered, plans, facts] = await Promise.all([
      db.select({ name: services.name, summary: services.summary, minutes: services.durationMinutes }).from(services).where(eq(services.active, true)).orderBy(asc(services.sortOrder)),
      db.select({ name: pricePlans.name, blurb: pricePlans.blurb, amountPence: pricePlans.amountPence, sessions: pricePlans.sessions }).from(pricePlans).where(eq(pricePlans.active, true)).orderBy(asc(pricePlans.sortOrder)),
      lessonsRead(db, version.lessonRefs, "fact"),
    ]);
    const text = [
      "Services (as shown on the website):",
      ...(offered.length ? offered.map((s) => `- ${s.name}${s.summary ? `: ${s.summary}` : ""} (${s.minutes} minutes)`) : ["- None are listed at the moment."]),
      "",
      "Prices (in pounds sterling):",
      ...(plans.length ? plans.map((p) => `- ${p.name}: ${displayPrice(p.amountPence)}${p.sessions > 1 ? ` for ${p.sessions} sessions` : ""}${p.blurb ? `. ${p.blurb}` : ""}`) : ["- None are listed at the moment."]),
      "",
      `Also offered: ${introChat.title}. ${introChat.text}`,
      "",
      "Sessions are online. ThriveSphere is a non-clinical service: it does not assess, diagnose or treat.",
      // Facts about the business that staff have added in Training, in the wording this version was made with.
      ...(facts.length ? ["", "Also true of the business, added by its staff:", ...facts.map((f) => `- ${f.title}: ${f.body.replace(/\s+/g, " ")}`)] : []),
    ].join("\n");
    return { ok: true, text };
  },
});
