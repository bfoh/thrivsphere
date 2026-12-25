import * as React from "react";
import { ApiError, useApi } from "./api";
import { useSession } from "./session";

export type Me = { side: "client" | "staff"; name: string | null; email?: string | null; step: "age" | "intake" | "consent" | "complete" };

const Context = React.createContext<{ me: Me | null; error: ApiError | null; again: () => void } | null>(null);

export function useMe() {
  const v = React.useContext(Context);
  if (!v) throw new Error("useMe is outside MeProvider");
  return v;
}

/** Asks the website who this is, once they have signed in. */
export function MeProvider({ children }: { children: React.ReactNode }) {
  const { signedIn } = useSession();
  const api = useApi();
  const [state, setState] = React.useState<{ me: Me | null; error: ApiError | null }>({ me: null, error: null });
  const [tries, setTries] = React.useState(0);

  React.useEffect(() => {
    if (!signedIn) return;
    let here = true;
    api.get<Me>("/api/mobile/v1/me").then(
      (me) => here && setState({ me, error: null }),
      (error: ApiError) => here && setState({ me: null, error })
    );
    return () => {
      // Whoever signs in next must not see the last person's side of the app.
      here = false;
      setState({ me: null, error: null });
    };
  }, [api, signedIn, tries]);

  const value = React.useMemo(() => ({ ...state, again: () => setTries((n) => n + 1) }), [state]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
