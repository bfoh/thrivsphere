import * as React from "react";
import { useApi, within } from "./api";
import { forgetFiles } from "./files";
import { turnOff } from "./notices";
import { useSession } from "./session";

/** Signing out. It needs the internet, and says so rather than seeming to have worked. */
export function useLeave() {
  const { signOut } = useSession();
  const api = useApi();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const leave = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    forgetFiles();
    try {
      // While there is still a pass to tell the website with.
      await turnOff(api);
      await within(signOut(), 20_000);
    } catch {
      setFailed("We couldn't sign you out, so you're still signed in. Check your internet connection and try again.");
    }
    setBusy(false);
  };
  return { leave, busy, failed };
}
