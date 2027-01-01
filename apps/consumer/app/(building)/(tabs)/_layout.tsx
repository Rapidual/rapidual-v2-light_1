import { AppTabs } from "@/components/AppTabs";

export default function BuildingTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "desk", title: "Desk", icon: "file-tray-full" },
        { name: "building-report", title: "Report", icon: "leaf" },
        { name: "building-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
