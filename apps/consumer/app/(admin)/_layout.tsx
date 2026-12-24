import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [{ name: "pickup-days" }];

export default function AdminLayout() {
  return <StaffShell mode="admin" screens={SCREENS} />;
}
