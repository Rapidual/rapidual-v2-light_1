import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [{ name: "washhq/[orderId]" }];

export default function WashHqLayout() {
  return <StaffShell mode="washhq" screens={SCREENS} />;
}
