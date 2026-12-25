import { DEVICE } from "@/lib/device";
import { useOpenFile } from "@/lib/files";
import { useLoad } from "@/lib/load";
import { Row } from "@/ui/forms";
import { Card, Notice, Page, Waiting, Words } from "@/ui/kit";

type Data = { documents: { id: string; name: string; type: string; line: string }[] };

export default function Documents() {
  const { data, error, refresh, refreshing } = useLoad<Data>("/api/mobile/v1/documents");
  const files = useOpenFile();
  return (
    <Page back refresh={{ on: refreshing, go: () => void refresh() }}>
      <Words kind="title">Your documents</Words>
      <Words>Anything your practitioner has shared with you.</Words>
      {!data ? <Waiting error={error} again={() => void refresh()} /> : error && <Notice still>{error.message} This may be out of date.</Notice>}
      {files.error && <Notice>{files.error}</Notice>}
      {data?.documents.length === 0 && <Card><Words>Nothing has been shared with you yet.</Words></Card>}
      {data && data.documents.length > 0 && (
        <>
          <Card style={{ gap: 0, paddingVertical: 8 }}>
            {data.documents.map((d) => {
              const path = `/api/documents/${d.id}`;
              return <Row key={d.id} icon="file" label={d.name} note={files.opening === path ? "Opening…" : d.line} press={() => void files.open(path, d.name, d.type)} />;
            })}
          </Card>
          <Words kind="small">A document may open in another app on your {DEVICE}, and that app may keep a copy. ThriveSphere doesn't.</Words>
        </>
      )}
    </Page>
  );
}
