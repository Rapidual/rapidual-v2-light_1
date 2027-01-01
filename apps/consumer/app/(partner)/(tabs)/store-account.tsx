import { AccountScreen } from "@/components/account/AccountScreen";

export default function Account() {
  return <AccountScreen mode="partner" rows={[{ icon: "wallet", label: "Pay", href: "/store-pay", testID: "account-store-pay" }]} />;
}
