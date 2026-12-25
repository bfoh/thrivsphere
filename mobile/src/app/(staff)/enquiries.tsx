import { router } from "expo-router";
import * as React from "react";
import { useLoad } from "@/lib/load";
import { Chip, Chips, Row } from "@/ui/forms";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type List = { enquiries: { id: string; reference: string; name: string; about: string; status: string; isNew: boolean; open: boolean; received: string; with: string | null; existing: boolean }[] };

export default function StaffEnquiries() {
  const [all, setAll] = React.useState(false);
  const { data, error, refresh, refreshing } = useLoad<List>(`/api/mobile/v1/staff/enquiries${all ? "?show=all" : ""}`);
  return (
    <Page back refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Enquiries</Words>
      <Chips>
        <Chip label="Open" on={!all} press={() => setAll(false)} />
        <Chip label="All" on={all} press={() => setAll(true)} />
      </Chips>
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice still>{error.message} This may be out of date.</Notice>}
      {data?.enquiries.length === 0 && <Card><Words>{all ? "No enquiries yet." : "Nothing open."}</Words></Card>}
      {data && data.enquiries.length > 0 && (
        <Card style={{ paddingVertical: 8, gap: 4 }}>
          {data.enquiries.map((e) => (
            <Row key={e.id} label={e.name} note={`${e.about}${e.existing ? ", existing client" : ""}. ${e.isNew ? "" : `${e.status}. `}${e.with ? `With ${e.with}` : "Not assigned"}. ${e.received}`} press={() => router.push({ pathname: "/enquiry/[id]", params: { id: e.id } })} tag={e.isNew && "New"} />
          ))}
        </Card>
      )}
    </Page>
  );
}
