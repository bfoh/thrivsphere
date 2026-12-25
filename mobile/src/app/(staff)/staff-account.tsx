import { Account } from "@/ui/Account";
import { Row, openPage } from "@/ui/forms";
import { Card } from "@/ui/kit";

export default function StaffAccount() {
  return (
    <Account>
      <Card style={{ paddingVertical: 8 }}>
        <Row icon="inbox" label="The full back office" note="Client records, notes and everything else are on the website." outside press={() => openPage("/admin")} />
      </Card>
    </Account>
  );
}
