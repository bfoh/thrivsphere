import { AppTabs } from "@/ui/Tabs";

export default function ClientLayout() {
  return <AppTabs tabs={[{ name: "home", title: "Home", icon: "home" }, { name: "account", title: "Account", icon: "user" }]} />;
}
