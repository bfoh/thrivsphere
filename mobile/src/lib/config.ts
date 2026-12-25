/**
 * Where the app finds ThriveSphere. Everything here is public.
 *
 * With EXPO_PUBLIC_STAND_IN=1 a development build talks to the pretend website
 * on this computer (scripts/mobile-stand-in.ts), with made-up people in it.
 * `__DEV__` is false in every build that leaves this computer, so that way in
 * is not in the app people install. Where it is used, `__DEV__` is written out as
 * well, so that the words and buttons are left out of that app too.
 */
export const STAND_IN = __DEV__ && process.env.EXPO_PUBLIC_STAND_IN === "1";

export const SITE = "https://thrivsphere.org";
export const API = STAND_IN ? "http://localhost:4400" : SITE;

/** Clerk's public key is only the address of our sign-in service, written another way. */
export const CLERK_KEY = `pk_live_${btoa("clerk.thrivsphere.org$").replace(/=+$/, "")}`;
