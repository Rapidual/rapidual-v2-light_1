import { AccountScreen } from "@/components/account/AccountScreen";

export default function Account() {
  return <AccountScreen mode="admin" rows={[
    { icon: "stats-chart", label: "Numbers", href: "/numbers", testID: "admin-numbers" },
    { icon: "flash", label: "Pick up now", href: "/on-demand", testID: "admin-on-demand" },
    { icon: "calendar", label: "Pickup days", href: "/pickup-days", testID: "admin-pickup-days" },
  ]} />;
}
