import { AppTabs } from "@/components/AppTabs";
import { cartCount, useCart } from "@/sameday/cart";
import { useStoresShown } from "@/sameday/useSameDay";

export default function CustomerTabs() {
  const inCart = useCart(cartCount);
  const stores = useStoresShown();
  return (
    <AppTabs
      tabs={[
        { name: "index", title: "Home", icon: "home", testID: "tab-home" },
        { name: "marketplace", title: "Shop", icon: "storefront", testID: "tab-shop", badge: inCart, hidden: !stores },
        { name: "activity", title: "Orders", icon: "receipt", testID: "tab-orders" },
        { name: "profile", title: "Account", icon: "person", testID: "tab-account" },
      ]}
    />
  );
}
