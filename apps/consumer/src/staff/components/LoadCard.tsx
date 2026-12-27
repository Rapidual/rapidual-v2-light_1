import { useRouter } from "expo-router";
import { Button, Card, Text } from "@rapidual/ui";
import type { BagRow, DispatchWorld, StopRow } from "@rapidual/utils";
import { unloaded } from "@/staff/lib/outbox";
import { ocToday } from "@/staff/lib/ocDate";
import { useOps } from "@/staff/store/manifest";

export interface Loading { stop: StopRow; bags: BagRow[]; left: BagRow[] }
/** Today's returns, in the order they're driven, with what still has to go in the car. Empty when that check is off. */
export function loadingToday(world: DispatchWorld, userId: string, today: string): Loading[] {
  return world.stops.filter((s) => s.kind === "laundry_return" && s.loadedTags !== undefined && s.assignedDriverId === userId && s.serviceDate <= today && s.status === "pending").sort((a, b) => a.seq - b.seq)
    .map((stop) => { const bags = world.bags.filter((b) => b.orderId === stop.orderId); return { stop, bags, left: unloaded(stop, bags) }; });
}

/** Clean bags waiting at WashHQ for this driver. Gone once every one is in the car. */
export function LoadCard() {
  const router = useRouter();
  const world = useOps((s) => s.world), userId = useOps((s) => s.userId);
  const left = loadingToday(world, userId, ocToday()).reduce((n, l) => n + l.left.length, 0);
  if (left === 0) return null;
  return (
    <Card elevated className="mb-4" testID="load-card">
      <Text variant="heading">{`${left} clean ${left === 1 ? "bag" : "bags"} to load`}</Text>
      <Text variant="body" className="mt-1">Scan each one into your car at WashHQ.</Text>
      <Button title="Scan bags into your car" className="mt-4" onPress={() => router.push("/(drive)/load")} testID="load-open" />
    </Card>
  );
}
