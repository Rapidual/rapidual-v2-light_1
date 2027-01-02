import { bagName } from "@/lib/bagName";
import { bagFor } from "@/staff/lib/outbox";
import { useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { cleanBagTag, relativeDayLabel } from "@rapidual/shared";
import { Card, Text } from "@rapidual/ui";
import type { BagRow } from "@rapidual/utils";
import { BagScanner } from "@/staff/components/BagScanner";
import { orderTag } from "@/staff/components/IntakeOrder";
import { failure, success } from "@/staff/lib/haptics";
import { usePlant } from "@/staff/data/plantNames";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";

const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

/** Clean bags, by order: how many are scanned out, and how many are still in the wash. */
export function packing(bags: readonly BagRow[]): { orderId: string; packed: number; total: number; left: string[] }[] {
  const byOrder = new Map<string, BagRow[]>();
  for (const b of bags) byOrder.set(b.orderId, [...(byOrder.get(b.orderId) ?? []), b]);
  return [...byOrder.entries()].flatMap(([orderId, list]) => {
    if (!list.some((b) => b.custody === "washing" || b.custody === "ready")) return [];
    return [{ orderId, total: list.length, packed: list.filter((b) => b.custody === "ready").length, left: list.filter((b) => b.custody !== "ready").map(bagName) }];
  });
}

/** Each clean bag is scanned before it goes on a shelf, so an order never leaves a bag behind. */
export function ScanOut() {
  const world = useOps((s) => s.world);
  const drivers = useOps((s) => s.drivers);
  const packBag = useOps((s) => s.packBag);
  const [current, setCurrent] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const orders = packing(world.bags);
  const plant = usePlant((s) => s.orders);
  const nameOf = (orderId: string) => plant.get(orderId)?.name ?? world.stops.find((s) => s.orderId === orderId)?.customerName ?? "Laundry order";
  const goesBack = (orderId: string) => {
    const stop = world.stops.find((s) => s.orderId === orderId && s.kind === "laundry_return");
    const day = plant.get(orderId)?.backOn ?? stop?.serviceDate;
    if (!day) return null;
    const driver = plant.get(orderId)?.backWith ?? drivers.find((d) => d.id === stop?.assignedDriverId)?.name.split(" ")[0];
    return `${relativeDayLabel(day)}${driver ? `, with ${driver}` : ". No driver yet"}`;
  };
  const onScan = async (code: string) => {
    const tag = cleanBagTag(code);
    const bag = bagFor(world, tag);
    const problem = await packBag(tag);
    if (bag) setCurrent(bag.orderId);
    if (problem) { failure(); setNotice({ text: problem, bad: true }); return; }
    success();
    const now = packing(useOps.getState().world.bags).find((o) => o.orderId === bag?.orderId);
    setNotice({ text: now && now.packed === now.total ? `All ${bagWord(now.total)} for ${orderTag(now.orderId)} are packed` : `${bag ? bagName(bag) : tag} is packed`, bad: false });
  };
  // Half-packed first. That's the one that could leave a bag behind.
  const sorted = [...orders].sort((a, b) => Number(b.orderId === current) - Number(a.orderId === current) || Number(b.packed > 0 && b.packed < b.total) - Number(a.packed > 0 && a.packed < a.total) || a.packed / a.total - b.packed / b.total);
  return (
    <View testID="scan-out">
      <BagScanner onScan={(code) => void onScan(code)} />
      {notice ? (
        <View className="flex-row items-center mt-3" accessible accessibilityRole="alert" accessibilityLabel={notice.text} testID="out-notice">
          <Ionicons name={notice.bad ? "alert-circle" : "checkmark-circle"} size={20} color={notice.bad ? colors.danger : colors.success} />
          <Text className={`ml-2 flex-1 ${notice.bad ? "text-danger" : "text-ink"}`}>{notice.text}</Text>
        </View>
      ) : null}
      <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3">Clean and going back</Text>
      {sorted.length === 0 ? <Card testID="out-empty"><Text variant="heading" className="text-base">Nothing in the wash</Text><Text variant="caption" className="mt-1">Orders show up here once washing starts.</Text></Card> : null}
      {sorted.map((o) => {
        const all = o.packed === o.total;
        return (
          <Card key={o.orderId} className="mb-3" testID={`out-${o.orderId}`}>
            <View className="flex-row items-center">
              <Text variant="heading" className="flex-1">{nameOf(o.orderId)} · {orderTag(o.orderId)}</Text>
              {all ? <Ionicons name="checkmark-circle" size={22} color={colors.success} /> : null}
            </View>
            <Text variant="body" className="mt-1">{all ? `${bagWord(o.total)} packed` : `${o.packed} of ${bagWord(o.total)} packed`}</Text>
            {goesBack(o.orderId) ? <Text variant="caption" className="mt-0.5">Goes back {goesBack(o.orderId)}</Text> : null}
            {!all && o.packed > 0 ? <Text variant="body" className="mt-2" testID={`out-left-${o.orderId}`}>Still to find: {o.left.join(", ")}</Text> : null}
          </Card>
        );
      })}
    </View>
  );
}
