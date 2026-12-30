import { useConsole } from "@/admin/useConsole";
import { AccountScreen, type AccountRow } from "@/components/account/AccountScreen";

const CONSOLE: readonly AccountRow[] = [
  { icon: "map", label: "Today on a map", href: "/live", testID: "admin-live" },
  { icon: "receipt", label: "Laundry orders", href: "/laundry-orders", testID: "admin-laundry-orders" },
  { icon: "play-back", label: "Replay a day", href: "/replay", testID: "admin-replay" },
];

export default function Account() {
  const on = useConsole();
  return <AccountScreen mode="admin" rows={[
    ...(on ? CONSOLE : []),
    { icon: "bag-check", label: "Same-day orders", href: "/same-day", testID: "admin-same-day" },
    { icon: "stats-chart", label: "Numbers", href: "/numbers", testID: "admin-numbers" },
    { icon: "wallet", label: "Driver pay", href: "/driver-pay", testID: "admin-driver-pay" },
    { icon: "home", label: "Neighbors", href: "/neighbors", testID: "admin-neighbors" },
    { icon: "flash", label: "Pick up now", href: "/on-demand", testID: "admin-on-demand" },
    { icon: "bag-handle", label: "Local store orders", href: "/shop-orders", testID: "admin-shop-orders" },
    { icon: "calendar", label: "Pickup days", href: "/pickup-days", testID: "admin-pickup-days" },
  ]} />;
}
