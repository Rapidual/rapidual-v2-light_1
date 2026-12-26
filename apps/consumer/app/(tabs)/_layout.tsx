import { AppTabs } from "@/components/AppTabs";
import { shopCartCount, useShopCart } from "@/store/shopCart";

export default function CustomerTabs() {
  const inCart = useShopCart(shopCartCount);
  return (
    <AppTabs
      tabs={[
        { name: "index", title: "Home", icon: "home", testID: "tab-home" },
        { name: "marketplace", title: "Shop", icon: "storefront", testID: "tab-shop", badge: inCart },
        { name: "activity", title: "Orders", icon: "receipt", testID: "tab-orders" },
        { name: "profile", title: "Account", icon: "person", testID: "tab-account" },
      ]}
    />
  );
}
