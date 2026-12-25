import * as Application from "expo-application";
import { openBrowserAsync } from "expo-web-browser";
import { SITE } from "@/lib/config";
import { useMe } from "@/lib/me";
import { useSession } from "@/lib/session";
import { Button, Card, Page, TextButton, Words } from "./kit";

const PAGES = [
  ["Privacy policy", "privacy"],
  ["Confidentiality", "confidentiality"],
  ["Terms", "terms"],
  ["Complaints", "complaints"],
  ["Contact us", "contact"],
] as const;

export function Account({ more }: { more: { label: string; path: string; note: string } }) {
  const { me } = useMe();
  const { signOut } = useSession();
  return (
    <Page tabs>
      <Words kind="title">{me?.name ?? "Your account"}</Words>
      <Card>
        <Words kind="heading">{more.label}</Words>
        <Words>{more.note}</Words>
        <TextButton label="Open thrivsphere.org" onPress={() => void openBrowserAsync(`${SITE}${more.path}`)} />
      </Card>
      <Card style={{ gap: 0 }}>
        <Words kind="heading" style={{ marginBottom: 6 }}>About ThriveSphere</Words>
        {PAGES.map(([label, path]) => <TextButton key={path} label={label} onPress={() => void openBrowserAsync(`${SITE}/${path}`)} />)}
      </Card>
      <Button label="Sign out" tone="plain" onPress={() => void signOut()} />
      <Words kind="small" style={{ textAlign: "center" }}>Version {Application.nativeApplicationVersion}</Words>
    </Page>
  );
}
