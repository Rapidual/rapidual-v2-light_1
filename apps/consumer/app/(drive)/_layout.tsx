import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [
  { name: "stop/[id]" },
  { name: "stops/[stopId]", fade: true },
  { name: "earnings/day/[serviceDate]" },
  { name: "earnings/week/[weekStart]" },
];

export default function DriveLayout() {
  return <StaffShell mode="driver" screens={SCREENS} />;
}
