import type * as real from "@/lib/stripe";

/** Stands in for Stripe: remembers what it was asked for, and takes no money. */
type Asked = Parameters<typeof real.createCheckoutSession>[0];
export const asked: Asked[] = [];

export async function createCheckoutSession(params: Asked): Promise<real.CheckoutSession> {
  asked.push(params);
  return { id: `cs_stand_in_${asked.length}`, url: `${process.env.STAND_IN_CHECKOUT ?? "https://checkout.stripe.test/"}${asked.length}` };
}

export const expireCheckoutSession = async () => {
  throw new Error("Not in the stand-in.");
};
export const retrieveCheckoutSession = async () => {
  throw new Error("Not in the stand-in.");
};
