import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { fetchRoom } from "@/admin/room";
import { useConsole } from "@/admin/useConsole";
import { AccountScreen, type AccountRow } from "@/components/account/AccountScreen";

const CONSOLE: readonly AccountRow[] = [
  { icon: "map", label: "Today on a map", href: "/live", testID: "admin-live" },
  { icon: "receipt", label: "Laundry orders", href: "/laundry-orders", testID: "admin-laundry-orders" },
  { icon: "play-back", label: "Replay a day", href: "/replay", testID: "admin-replay" },
];

export default function Account() {
  const on = useConsole();
  // Shown once it's on for this person. Nobody taps through to a screen that isn't open.
  const [room, setRoom] = useState(false);
  useFocusEffect(useCallback(() => { void fetchRoom().then((r) => { if (r) setRoom(r !== "old" && r.on); }); }, []));
  return <AccountScreen mode="admin" rows={[
    ...(on ? CONSOLE : []),
    ...(room ? [{ icon: "pulse", label: "War room", href: "/room", testID: "admin-room" } as const] : []),
    { icon: "paper-plane", label: "Messages to customers", href: "/updates", testID: "admin-updates" },
    { icon: "bag-check", label: "Same-day orders", href: "/same-day", testID: "admin-same-day" },
    { icon: "stats-chart", label: "Numbers", href: "/numbers", testID: "admin-numbers" },
    { icon: "calculator", label: "Books", href: "/books", testID: "admin-books" },
    { icon: "wallet", label: "Driver pay", href: "/driver-pay", testID: "admin-driver-pay" },
    { icon: "id-card", label: "Driver records", href: "/driver-records/papers", testID: "admin-driver-records" },
    { icon: "home", label: "Neighbors", href: "/neighbors", testID: "admin-neighbors" },
    { icon: "pricetag", label: "Partner codes", href: "/codes", testID: "admin-codes" },
    { icon: "business", label: "Buildings", href: "/buildings", testID: "admin-buildings" },
    { icon: "leaf", label: "Impact numbers", href: "/impact-proof", testID: "admin-impact" },
    { icon: "flash", label: "Pick up now", href: "/on-demand", testID: "admin-on-demand" },
    { icon: "bag-handle", label: "Local store orders", href: "/shop-orders", testID: "admin-shop-orders" },
    { icon: "calendar", label: "Pickup days", href: "/pickup-days", testID: "admin-pickup-days" },
    { icon: "toggle", label: "Switches", href: "/switches", testID: "admin-switches" },
  ]} />;
}
