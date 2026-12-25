import { AppTabs } from "@/ui/Tabs";

export default function ClientTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "home", title: "Home", icon: "home" },
        { name: "appointments", title: "Appointments", icon: "calendar" },
        { name: "messages", title: "Messages", icon: "message" },
        { name: "account", title: "Account", icon: "user" },
      ]}
    />
  );
}
