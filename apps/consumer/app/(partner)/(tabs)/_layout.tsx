import { AppTabs } from "@/components/AppTabs";

export default function PartnerTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "store-orders", title: "Orders", icon: "receipt" },
        { name: "store-products", title: "Products", icon: "pricetag" },
        { name: "my-store", title: "Store", icon: "storefront" },
        { name: "store-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
