import { startCheckout } from "@/app/actions/payments";
import { normaliseCode, penceLabel } from "@/lib/discounts";
import { appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";
import { getPortalPlans } from "@/lib/queries/portal-booking";

/** What this client can buy, at their own prices, as on /portal/purchase. */
export const GET = mobileRoute(async (request) => {
  const { clientId } = await appClient();
  const code = normaliseCode(new URL(request.url).searchParams.get("code") ?? "").slice(0, 24);
  const { closed, plans, codeMessage } = await getPortalPlans(clientId, code);
  return {
    closed,
    codeMessage,
    plans: plans.map((p) => ({
      slug: p.slug,
      name: p.name,
      blurb: p.blurb,
      sessions: p.sessions,
      months: p.validityDays ? Math.round(p.validityDays / 30) : null,
      featured: p.featured,
      price: penceLabel(p.offer.pricePence),
      was: p.offer.discount ? penceLabel(p.amountPence) : null,
      because: p.offer.discount?.label ?? null,
      free: p.offer.pricePence === 0,
      code: p.offer.discount?.kind === "code" ? code : null,
    })),
  };
});

export const POST = mobileRoute(async (request) => {
  await appClient();
  const { planSlug, code } = await sent(request);
  const done = await submit(startCheckout, { planSlug, code });
  if (done.status !== "go" || !("to" in done)) return done;
  // Off to Stripe or, with nothing to pay, to one of the website's own pages.
  return !done.to.startsWith("/")
    ? { status: "pay", url: done.to }
    : { status: "ok", message: "There was nothing to pay. Your sessions are in your account now, ready to book." };
});
