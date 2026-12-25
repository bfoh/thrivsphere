import { Redirect } from "expo-router";
import { useLeave } from "@/lib/leave";
import { useMe } from "@/lib/me";
import { useSession } from "@/lib/session";
import { Notice, Page, TextButton, Waiting } from "@/ui/kit";

/** Sends each person to their own side of the app. Seen only while that is being worked out. */
export default function Index() {
  const { ready, signedIn } = useSession();
  const { leave, busy, failed } = useLeave();
  const { me, error, again } = useMe();
  if (!ready) return <Page><Notice>{"We can't reach ThriveSphere. Check your internet connection, and this will open by itself. Urgent help works without it."}</Notice></Page>;
  if (!signedIn) return <Redirect href="/welcome" />;
  if (me) return <Redirect href={me.side === "staff" ? "/today" : me.step === "complete" ? "/home" : "/register"} />;
  return (
    <Page>
      <Waiting error={error} again={again} />
      {failed && <Notice>{failed}</Notice>}
      {error && <TextButton label="Sign out" disabled={busy} onPress={() => void leave()} style={{ alignSelf: "center" }} />}
    </Page>
  );
}
