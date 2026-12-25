import { getClerkInstance } from "@clerk/expo";
import { useSignIn, useSignUp } from "@clerk/expo/legacy";
import * as Apple from "expo-apple-authentication";
import { randomUUID } from "expo-crypto";
import { openAuthSessionAsync } from "expo-web-browser";
import * as React from "react";
import { Platform } from "react-native";
import { finish } from "./proof";

/**
 * Signing in with Google or Apple.
 *
 * Clerk's own ready-made hooks open a new account for anyone they don't know.
 * Here that would leave a client who used another email address looking at an
 * empty account, so "nobody" is an answer of its own and the screen asks first.
 */
export type Which = "google" | "apple";
/** Signed in; not known here; or they changed their mind. */
export type Came = "in" | "nobody" | "stopped";

/** The way back from Google's page. Clerk must have it on its list. */
export const BACK = "thrivesphere://sso-callback";

/** What Clerk is set to accept, so a button is there only once it will work. */
function accepted(): Which[] {
  const clerk = getClerkInstance() as unknown as { __internal_environment?: { userSettings?: { authenticatableSocialStrategies?: string[] } } };
  const on = clerk.__internal_environment?.userSettings?.authenticatableSocialStrategies ?? [];
  const which: Which[] = [];
  // Apple's rules want its button no lower than any other.
  if (Platform.OS === "ios" && on.includes("oauth_apple")) which.push("apple");
  if (on.includes("oauth_google")) which.push("google");
  return which;
}

const unfinished = { code: "other", message: "This account needs a step the app doesn't have yet. Please sign in with your email instead." };
const codeOf = (e: unknown) => (e as { code?: string; errors?: { code?: string }[] })?.errors?.[0]?.code ?? (e as { code?: string })?.code;

export function useSocial() {
  const { signIn, setActive, isLoaded } = useSignIn();
  const { signUp } = useSignUp();
  /** Apple gives a name once only, the first time. */
  const named = React.useRef<{ firstName?: string; lastName?: string }>({});

  const open = async (session: string | null | undefined): Promise<Came> => {
    if (!session || !setActive) throw unfinished;
    const { error } = await finish(async () => {
      await setActive({ session });
      return { error: null };
    });
    if (error) throw error;
    return "in";
  };
  /** What Clerk made of the answer that Google or Apple gave. */
  const settle = async (): Promise<Came> => {
    const answer = signIn!.firstFactorVerification;
    if (answer.status === "transferable" || answer.error?.code === "external_account_not_found") return "nobody";
    if (answer.error) throw answer.error;
    if (signIn!.status !== "complete") throw unfinished;
    return open(signIn!.createdSessionId);
  };

  const google = async (): Promise<Came> => {
    // Always asks which account: a phone may be shared, or hold several.
    try {
      await signIn!.create({ strategy: "oauth_google", redirectUrl: BACK, oidcPrompt: "select_account" });
    } catch (err) {
      const code = codeOf(err);
      // No code means no signal, which has words of its own. A refusal here is about settings, not them.
      throw !code || code === "too_many_requests" ? err : { code: "other", message: "We couldn't open Google just now. Please use your email instead." };
    }
    const page = signIn!.firstFactorVerification.externalVerificationRedirectURL;
    if (!page) throw unfinished;
    // Kept among the open apps, or looking up a code in another one would lose the page.
    const went = await openAuthSessionAsync(page.toString(), BACK, { showInRecents: true });
    if (went.type !== "success") return "stopped";
    const pass = new URL(went.url).searchParams.get("rotating_token_nonce");
    await signIn!.reload(pass ? { rotatingTokenNonce: pass } : undefined);
    return settle();
  };

  const apple = async (): Promise<Came> => {
    let given: Apple.AppleAuthenticationCredential;
    try {
      given = await Apple.signInAsync({
        requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL],
        nonce: randomUUID(),
      });
    } catch (err) {
      if (codeOf(err) === "ERR_REQUEST_CANCELED") return "stopped";
      throw err;
    }
    if (!given.identityToken) throw unfinished;
    named.current = { firstName: given.fullName?.givenName ?? undefined, lastName: given.fullName?.familyName ?? undefined };
    try {
      await signIn!.create({ strategy: "oauth_token_apple", token: given.identityToken });
    } catch (err) {
      if (codeOf(err) === "external_account_not_found") return "nobody";
      throw err;
    }
    return settle();
  };

  return {
    which: isLoaded ? accepted() : [],
    go: (which: Which) => {
      named.current = {};
      return which === "apple" ? apple() : google();
    },
    /** Open a new account for the person just answered "nobody", once they have said so. */
    make: async (): Promise<Came> => {
      const made = await signUp!.create({ transfer: true, ...named.current });
      if (made.status !== "complete") throw unfinished;
      return open(made.createdSessionId);
    },
  };
}
