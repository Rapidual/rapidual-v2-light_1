import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [{ name: "pickup-days" }, { name: "numbers" }, { name: "on-demand" }];

export default function AdminLayout() {
  return <StaffShell mode="admin" screens={SCREENS} />;
}
