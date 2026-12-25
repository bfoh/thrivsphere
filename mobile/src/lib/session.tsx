import { ClerkProvider, useAuth } from "@clerk/expo";
import { resourceCache } from "@clerk/expo/resource-cache";
import { tokenCache } from "@clerk/expo/token-cache";
import * as React from "react";
import { CLERK_KEY, STAND_IN } from "./config";

/** Who is signed in on this phone. The server decides what that lets them do. */
type Session = {
  ready: boolean;
  signedIn: boolean;
  /** A pass for one request. It lasts about a minute, so ask each time. */
  token: (fresh?: boolean) => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Development only: become one of the made-up people. */
  pretend?: (name: string) => void;
};

const Context = React.createContext<Session | null>(null);

export function useSession(): Session {
  const s = React.useContext(Context);
  if (!s) throw new Error("useSession is outside SessionProvider");
  return s;
}

function Real({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, getToken, signOut } = useAuth();
  const value = React.useMemo<Session>(
    () => ({
      ready: isLoaded,
      signedIn: !!isSignedIn,
      token: (fresh) => getToken({ skipCache: fresh }),
      signOut: async () => void (await signOut()),
    }),
    [isLoaded, isSignedIn, getToken, signOut]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function Pretend({ children }: { children: React.ReactNode }) {
  const [name, setName] = React.useState<string | null>(null);
  const value = React.useMemo<Session>(
    () => ({ ready: true, signedIn: !!name, token: async () => name && `stand-in-${name}`, signOut: async () => setName(null), pretend: setName }),
    [name]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  if (__DEV__ && STAND_IN) return <Pretend>{children}</Pretend>;
  return (
    // With the resource cache, opening the app with no internet still knows who is
    // signed in, and Clerk goes on trying. Without it, it gives up for good.
    // It is kept where the pass is, in the phone's own encrypted store.
    <ClerkProvider publishableKey={CLERK_KEY} tokenCache={tokenCache} __experimental_resourceCache={resourceCache} telemetry={false}>
      <Real>{children}</Real>
    </ClerkProvider>
  );
}
