import { router } from "expo-router";
import { Account } from "@/ui/Account";
import { Row, openPage } from "@/ui/forms";
import { Card } from "@/ui/kit";

export default function ClientAccount() {
  return (
    <Account>
      <Card style={{ gap: 0, paddingVertical: 8 }}>
        <Row icon="user" label="Your details" note="Emergency contact and emails" press={() => router.push("/details")} />
        <Row icon="heart" label="Our services" outside press={() => openPage("/services")} />
        <Row icon="book" label="Blog" outside press={() => openPage("/blog")} />
      </Card>
    </Account>
  );
}
