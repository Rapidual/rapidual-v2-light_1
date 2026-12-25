import { AppTabs } from "@/components/AppTabs";

export default function CustomerTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "index", title: "Home", icon: "home", testID: "tab-home" },
        { name: "marketplace", title: "Shop", icon: "storefront", testID: "tab-shop" },
        { name: "activity", title: "Orders", icon: "receipt", testID: "tab-orders" },
        { name: "profile", title: "Account", icon: "person", testID: "tab-account" },
      ]}
    />
  );
}
