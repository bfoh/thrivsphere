import { AppTabs } from "@/ui/Tabs";

export default function StaffLayout() {
  return <AppTabs tabs={[{ name: "today", title: "Today", icon: "calendar" }, { name: "staff-account", title: "Account", icon: "user" }]} />;
}
