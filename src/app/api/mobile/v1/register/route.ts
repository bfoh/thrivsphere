import { confirmAgeAndRegister, recordConsents, submitIntake } from "@/app/actions/onboarding";
import { isStaff } from "@/lib/authz";
import { Problem, appActor, mobileRoute, sent, submit } from "@/lib/mobile/api";
import { getOnboardingState } from "@/lib/onboarding";
import { CONSENT_ITEMS, REGISTRATION_STEPS, SUPPORT_AREAS, UNDER_18 } from "@/lib/registration-words";

const ACTIONS = { age: confirmAgeAndRegister, intake: submitIntake, consent: recordConsents };

/** Someone half way through, and never a member of staff who came here by accident. */
async function registering() {
  const actor = await appActor();
  const state = await getOnboardingState(actor.userId);
  if (isStaff(actor) && !state.clientId) throw new Problem(403, "no_access", "This part of the app is for clients.");
  return state;
}

/** Where they are in registering, and the words of that step, as on /portal/register. */
export const GET = mobileRoute(async () => {
  const { step } = await registering();
  return {
    step,
    steps: REGISTRATION_STEPS,
    ...(step === "intake" ? { supportAreas: SUPPORT_AREAS } : {}),
    ...(step === "consent" ? { consents: CONSENT_ITEMS } : {}),
  };
});

export const POST = mobileRoute(async (request) => {
  const { step } = await registering();
  const { step: theirs, ...values } = await sent(request);
  // Already finished, or a step ahead on another device: nothing is saved, and the app looks again.
  if (step === "complete" || theirs !== step) return { status: "ok", message: "" };
  const done = await submit(ACTIONS[step], values);
  if (done.status !== "go") return done;
  return "to" in done && done.to === "/portal/not-eligible" ? { status: "refused", ...UNDER_18 } : { status: "ok", message: "" };
});
