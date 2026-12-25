import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [{ name: "pickup-days" }, { name: "numbers" }, { name: "on-demand" }, { name: "shop-orders" }, { name: "live" }, { name: "replay" }, { name: "laundry-orders" }, { name: "laundry-order/[id]" }];

export default function AdminLayout() {
  return <StaffShell mode="admin" screens={SCREENS} />;
}
