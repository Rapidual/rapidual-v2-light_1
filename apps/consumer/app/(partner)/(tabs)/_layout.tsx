import { AppTabs } from "@/components/AppTabs";
import { useToPack } from "@/partner/toPack";

export default function PartnerTabs() {
  const waiting = useToPack((s) => s.count);
  return (
    <AppTabs
      tabs={[
        { name: "store-orders", title: "Orders", icon: "receipt", badge: waiting },
        { name: "store-products", title: "Products", icon: "pricetag" },
        { name: "my-store", title: "Store", icon: "storefront" },
        { name: "store-account", title: "Account", icon: "person" },
      ]}
    />
  );
}
