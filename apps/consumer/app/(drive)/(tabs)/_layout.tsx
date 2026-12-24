import { StaffTabs } from "@/staff/components/StaffTabs";

export default function DriveTabs() {
  return (
    <StaffTabs
      tabs={[
        { name: "manifest", title: "Drive", icon: "navigate" },
        { name: "earnings", title: "Earnings", icon: "wallet" },
        { name: "drive-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
