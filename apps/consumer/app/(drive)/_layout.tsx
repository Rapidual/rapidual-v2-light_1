import { StaffShell } from "@/staff/components/StaffShell";

const SCREENS = [
  { name: "stop/[id]" },
  { name: "load" },
  { name: "route-map" },
  { name: "stops/[stopId]", fade: true },
  { name: "papers" },
  { name: "benefits" },
  { name: "incident" },
  { name: "earnings/pay" },
  { name: "earnings/day/[serviceDate]" },
  { name: "earnings/week/[weekStart]" },
];

export default function DriveLayout() {
  return <StaffShell mode="driver" screens={SCREENS} />;
}
