import type * as real from "@/lib/stripe";

/** Stands in for Stripe: remembers what it was asked for, and takes no money. */
type Asked = Parameters<typeof real.createCheckoutSession>[0];
export const asked: Asked[] = [];

export async function createCheckoutSession(params: Asked): Promise<real.CheckoutSession> {
  asked.push(params);
  return { id: `cs_stand_in_${asked.length}`, url: `${process.env.STAND_IN_CHECKOUT ?? "https://checkout.stripe.test/"}${asked.length}` };
}

/** Payment pages closed. Any in `paid` is refused, as Stripe does. */
export const expired: string[] = [];
export const paid = new Set<string>();
export async function expireCheckoutSession(id: string): Promise<real.CheckoutSession> {
  if (paid.has(id)) throw new Error("Already complete.");
  expired.push(id);
  return { id, url: null, status: "expired" };
}
export const retrieveCheckoutSession = async () => {
  throw new Error("Not in the stand-in.");
};
