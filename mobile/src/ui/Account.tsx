import * as Application from "expo-application";
import { router } from "expo-router";
import * as React from "react";
import { View } from "react-native";
import { NOT_CLINICAL } from "@/lib/help";
import { useLeave } from "@/lib/leave";
import { useMe } from "@/lib/me";
import { Row, openPage } from "./forms";
import { NoticeSwitch } from "./Notices";
import { Button, Card, Notice, Page, TextButton, Words } from "./kit";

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
      <View>
        <Words kind="title">{me?.name ?? "Your account"}</Words>
        {me && <Words kind="small">{me.side === "staff" ? "Staff account" : "Client account"}{me.email ? `, signed in as ${me.email}` : ""}</Words>}
      </View>
      {children}
      <NoticeSwitch />
      <Card style={{ gap: 0, paddingVertical: 8 }}>
        {PAGES.map(([label, path]) => <Row key={path} label={label} outside press={() => openPage(path)} />)}
      </Card>
      <Words kind="small" style={{ textAlign: "center" }}>{NOT_CLINICAL}</Words>
      <SignOut />
      {me?.side === "client" && <CloseAccount />}
      <Words kind="small" style={{ textAlign: "center" }}>Version {Application.nativeApplicationVersion}</Words>
    </Page>
  );
}

/** Apple and Google both ask for this to be easy to find. */
export function CloseAccount() {
  return <TextButton label="Delete your account" onPress={() => router.push("/close")} style={{ alignSelf: "center" }} />;
}

export function SignOut() {
  const { leave, busy, failed } = useLeave();
  return (
    <>
      {failed && <Notice>{failed}</Notice>}
      <Button label="Sign out" tone="plain" busy={busy} onPress={() => void leave()} />
    </>
  );
}
