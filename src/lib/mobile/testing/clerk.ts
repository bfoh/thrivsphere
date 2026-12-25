import { headers } from "./next-headers";

/** Stands in for Clerk: "Bearer stand-in-cara" is Cara, and anything else is nobody. */
export async function auth(): Promise<{ userId: string | null }> {
  const name = /^Bearer stand-in-([a-z]+)$/.exec((await headers()).get("authorization") ?? "")?.[1];
  return { userId: name ? `auth-${name}` : null };
}

export const currentUser = async () => null;
