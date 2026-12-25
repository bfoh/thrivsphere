import { Account } from "@/ui/Account";

export default function ClientAccount() {
  return <Account more={{ label: "Everything else", path: "/portal", note: "Messages, worksheets, documents and booking are on the website for now." }} />;
}
