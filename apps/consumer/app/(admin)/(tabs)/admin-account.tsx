import { AccountScreen } from "@/components/account/AccountScreen";

export default function Account() {
  return <AccountScreen mode="admin" rows={[{ icon: "calendar", label: "Pickup days", href: "/pickup-days", testID: "admin-pickup-days" }]} />;
}
