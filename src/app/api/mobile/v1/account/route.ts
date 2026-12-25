import { closeOwnAccount } from "@/app/actions/close-account";
import { whatClosingMeans } from "@/lib/close-account";
import { CLOSE_AGREE, CLOSE_TITLE, closingWords } from "@/lib/close-account-words";
import { Problem, appActor, mobileRoute, sent, submit } from "@/lib/mobile/api";

/** Deleting an account, as on /portal/close. Open to someone who hasn't finished registering. */
async function theirs() {
  const actor = await appActor();
  if (actor.role !== "client") throw new Problem(403, "no_access", "Staff accounts are removed by a founder, on the website.");
  return actor;
}

export const GET = mobileRoute(async () => {
  const { clientId } = await theirs();
  return { title: CLOSE_TITLE, agree: CLOSE_AGREE, ...closingWords(await whatClosingMeans(clientId, new Date())) };
});

export const POST = mobileRoute(async (request) => {
  await theirs();
  return submit(closeOwnAccount, { ...(await sent(request)), from: "" });
});
