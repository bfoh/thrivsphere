export * from "../../clerk-admin";

/** Sign-ins the website asked to have deleted. Nothing is sent to Clerk. */
export const deleted: string[] = [];
export const clerk = { down: false };

export async function deleteUser(authId: string) {
  if (clerk.down) return { ok: false as const, reason: "made-up outage" };
  deleted.push(authId);
  return { ok: true as const, value: undefined };
}
