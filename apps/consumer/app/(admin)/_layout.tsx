import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [{ name: "pickup-days" }, { name: "numbers" }, { name: "on-demand" }, { name: "shop-orders" }, { name: "same-day/index" }, { name: "same-day/stores" }, { name: "same-day/[chain]" }, { name: "same-day/import" }, { name: "same-day/branches" }, { name: "room" }, { name: "driver-pay" }, { name: "driver-records/[tab]" }, { name: "neighbors" }, { name: "impact-proof" }, { name: "updates" }, { name: "codes" }, { name: "buildings" }, { name: "books" }, { name: "switches" }, { name: "live" }, { name: "replay" }, { name: "laundry-orders" }, { name: "laundry-order/[id]" }];

export default function AdminLayout() {
  return <StaffShell mode="admin" screens={SCREENS} />;
}
