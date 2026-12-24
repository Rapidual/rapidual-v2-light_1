import { AppTabs } from "@/components/AppTabs";

export default function DriveTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "manifest", title: "Drive", icon: "navigate" },
        { name: "earnings", title: "Earnings", icon: "wallet" },
        { name: "drive-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
