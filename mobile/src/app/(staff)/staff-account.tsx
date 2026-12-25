import { Account } from "@/ui/Account";

export default function StaffAccount() {
  return <Account more={{ label: "The full back office", path: "/admin", note: "Client records, notes and everything else are on the website." }} />;
}
