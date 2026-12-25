import { checkDiscountCode } from "@/app/actions/discounts";
import { appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";

/** What a discount code would do to the price. Checked again when they pay. */
export const POST = mobileRoute(async (request) => {
  await appClient();
  return submit(checkDiscountCode, await sent(request));
});
