import { AppTabs } from "@/ui/Tabs";

export default function StaffTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "today", title: "Today", icon: "home" },
        { name: "diary", title: "Diary", icon: "calendar" },
        { name: "inbox", title: "Messages", icon: "message" },
        { name: "clients", title: "Clients", icon: "user" },
        { name: "staff-account", title: "More", icon: "more" },
      ]}
    />
  );
}
