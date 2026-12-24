import { StaffTabs } from "@/staff/components/StaffTabs";

export default function AdminTabs() {
  return (
    <StaffTabs
      tabs={[
        { name: "dispatch", title: "Assign", icon: "people" },
        { name: "reports", title: "Reports", icon: "flag" },
        { name: "admin-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
