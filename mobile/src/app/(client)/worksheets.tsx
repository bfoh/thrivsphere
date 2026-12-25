import { router } from "expo-router";
import { useLoad } from "@/lib/load";
import { Row } from "@/ui/forms";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Data = { worksheets: { id: string; title: string; note: string | null; open: boolean; line: string }[] };

export default function Worksheets() {
  const { data, error, refresh, refreshing } = useLoad<Data>("/api/mobile/v1/worksheets");
  return (
    <Page back refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Your worksheets</Words>
      <Words>Your practitioner may set a worksheet to try between sessions. Take your time; there are no right or wrong answers.</Words>
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice still>{error.message} This may be out of date.</Notice>}
      {data?.worksheets.length === 0 && <Card><Words>You have no worksheets at the moment.</Words></Card>}
      {data?.worksheets.map((w) => (
        <Card key={w.id}>
          <Row icon="book" label={w.title} note={w.line} press={() => router.push({ pathname: "/worksheet/[id]", params: { id: w.id } })} />
          {w.note && <Words kind="small">From your practitioner: {w.note}</Words>}
        </Card>
      ))}
    </Page>
  );
}
