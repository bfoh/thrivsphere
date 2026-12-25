import { router } from "expo-router";
import { Account } from "@/ui/Account";
import { Row, openPage } from "@/ui/forms";
import { Card } from "@/ui/kit";

export default function StaffAccount() {
  return (
    <Account>
      <Card style={{ paddingVertical: 8, gap: 4 }}>
        <Row icon="inbox" label="Enquiries" press={() => router.push("/enquiries")} />
        <Row icon="clock" label="Hours and time off" press={() => router.push("/hours")} />
      </Card>
      <Card style={{ paddingVertical: 8 }}>
        <Row icon="file" label="The full back office" note="Notes, safeguarding, supervision and everything else are on the website." outside press={() => openPage("/admin")} />
      </Card>
    </Account>
  );
}
