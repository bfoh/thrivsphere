import { Redirect } from "expo-router";
import { useApi } from "@/lib/api";
import { leavePhone } from "@/lib/notices";
import { useMe } from "@/lib/me";
import { useSession } from "@/lib/session";
import { Page, TextButton, Waiting } from "@/ui/kit";

/** Sends each person to their own side of the app. Seen only while that is being worked out. */
export default function Index() {
  const { signedIn, signOut } = useSession();
  const api = useApi();
  const { me, error, again } = useMe();
  if (!signedIn) return <Redirect href="/welcome" />;
  if (me) return <Redirect href={me.side === "staff" ? "/today" : me.step === "complete" ? "/home" : "/register"} />;
  return (
    <Page>
      <Waiting error={error} again={again} />
      {error && <TextButton label="Sign out" onPress={() => void leavePhone(api).then(signOut)} style={{ alignSelf: "center" }} />}
    </Page>
  );
}
