import * as Application from "expo-application";
import * as React from "react";
import { forgetFiles } from "@/lib/files";
import { useMe } from "@/lib/me";
import { useSession } from "@/lib/session";
import { Row, openPage } from "./forms";
import { Button, Card, Page, Words } from "./kit";

const PAGES = [
  ["Privacy policy", "/privacy"],
  ["Confidentiality", "/confidentiality"],
  ["Terms", "/terms"],
  ["Payments and cancellations", "/payments"],
  ["Complaints", "/complaints"],
  ["Contact us", "/contact"],
] as const;

/** The end of both sides of the app. What comes first is each side's own. */
export function Account({ children }: { children: React.ReactNode }) {
  const { me } = useMe();
  return (
    <Page tabs>
      <Words kind="title">{me?.name ?? "Your account"}</Words>
      {children}
      <Card style={{ gap: 0, paddingVertical: 8 }}>
        {PAGES.map(([label, path]) => <Row key={path} label={label} outside press={() => openPage(path)} />)}
      </Card>
      <SignOut />
      <Words kind="small" style={{ textAlign: "center" }}>Version {Application.nativeApplicationVersion}</Words>
    </Page>
  );
}

export function SignOut() {
  const { signOut } = useSession();
  return (
    <Button
      label="Sign out"
      tone="plain"
      onPress={() => {
        forgetFiles();
        void signOut();
      }}
    />
  );
}
