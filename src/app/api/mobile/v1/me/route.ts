import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { isStaff } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";
import { appActor, mobileRoute } from "@/lib/mobile/api";
import { getOnboardingState } from "@/lib/onboarding";

/** Who is signed in, and which side of the app they belong on. */
export const GET = mobileRoute(async () => {
  const actor = await appActor();
  const [[user], state] = await Promise.all([
    getDb().select({ displayName: users.displayName, email: users.email }).from(users).where(eq(users.id, actor.userId)).limit(1),
    getOnboardingState(actor.userId),
  ]);
  return {
    side: isStaff(actor) ? "staff" : "client",
    name: state.preferredName ?? firstName(user?.displayName),
    step: state.step,
    email: user?.email ?? null,
  };
});
