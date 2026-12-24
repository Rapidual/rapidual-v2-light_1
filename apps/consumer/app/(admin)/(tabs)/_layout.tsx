import { AppTabs } from "@/components/AppTabs";

export default function AdminTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "dispatch", title: "Assign", icon: "people" },
        { name: "approvals", title: "Drivers", icon: "car" },
        { name: "stores", title: "Stores", icon: "storefront" },
        { name: "reports", title: "Reports", icon: "flag" },
        { name: "admin-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
