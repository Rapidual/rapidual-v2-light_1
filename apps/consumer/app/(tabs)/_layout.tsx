import { AppTabs } from "@/components/AppTabs";
import { canDrive } from "@/lib/modes";
import { cartCount, useCart } from "@/sameday/cart";
import { useStoresShown } from "@/sameday/useSameDay";
import { useRoles } from "@/store/roles";

export default function CustomerTabs() {
  const inCart = useCart(cartCount);
  const stores = useStoresShown();
  const drive = useRoles((s) => canDrive(s.roles));
  return (
    <AppTabs
      tabs={[
        { name: "index", title: "Home", icon: "home", testID: "tab-home" },
        { name: "marketplace", title: "Shop", icon: "storefront", testID: "tab-shop", badge: inCart, hidden: !stores },
        { name: "activity", title: "Orders", icon: "receipt", testID: "tab-orders" },
        { name: "driver", title: "Driver", icon: "car", testID: "tab-driver", hidden: !drive },
        { name: "profile", title: "Account", icon: "person", testID: "tab-account" },
      ]}
    />
  );
}
