import { useEffect } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, Card } from "@rapidual/ui";
import type { BagCustody } from "@rapidual/shared";
import { BAG_CUSTODY_LABEL, custodyRank } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { DeskBar } from "@/components/DeskBar";
import { useOps } from "@/store/manifest";

export default function WashHQ() {
  const router = useRouter();
  const hydrate = useOps((s) => s.hydrate);
  const setDesk = useOps((s) => s.setDesk);
  useEffect(() => { setDesk("washhq"); }, [setDesk]);
  const ready = useOps((s) => s.ready);
  const live = useOps((s) => s.live);
  const sample = useOps((s) => s.sample);
  const error = useOps((s) => s.error);
  const roles = useOps((s) => s.roles);
  const world = useOps((s) => s.world);
  useEffect(() => { if (!ready) void hydrate(); }, [hydrate, ready]);

  const allowed = !live || roles.washhq || roles.admin;
  const orders = new Map<string, { name: string; slowest: BagCustody; count: number }>();
  for (const bag of world.bags) {
    if (bag.custody === "delivered" || bag.custody === "out_for_delivery" || bag.custody === "tagged") continue;
    const stop = world.stops.find((s) => s.orderId === bag.orderId);
    const current = orders.get(bag.orderId);
    if (!current) {
      orders.set(bag.orderId, { name: stop?.customerName ?? "Laundry order", slowest: bag.custody, count: 1 });
    } else {
      current.count += 1;
      if (custodyRank(bag.custody) < custodyRank(current.slowest)) current.slowest = bag.custody;
    }
  }
  const rows = [...orders.entries()].sort((a, b) => custodyRank(a[1].slowest) - custodyRank(b[1].slowest));

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2">
        <Text variant="label">PLANT</Text>
        <Text variant="title" className="mt-1 mb-4">WashHQ intake</Text>
        <DeskBar current="washhq" />
      </View>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-8">
        {sample ? (
          <Text variant="caption" className="mb-4">Demo plant. Bag scans and the count stay on this device until Supabase is configured.</Text>
        ) : null}
        {error ? <Text className="text-danger mb-4">{error}</Text> : null}
        {!allowed ? (
          <Card>
            <Text variant="heading">WashHQ staff only</Text>
            <Text variant="caption" className="mt-2">This login doesn't have is_washhq set. An admin grants it in SQL.</Text>
          </Card>
        ) : rows.length === 0 ? (
          <Card>
            <Text variant="heading">No bags in the plant</Text>
            <Text variant="caption" className="mt-2">Bags show up here after a driver scans them at pickup.</Text>
          </Card>
        ) : (
          rows.map(([orderId, row]) => (
            <Pressable key={orderId} testID={`washhq-order-${orderId}`} onPress={() => router.push(`/(app)/washhq/${orderId}`)}>
              <Card className="mb-3 flex-row items-center">
                <View className="w-10 h-10 rounded-xl bg-orange-500/15 items-center justify-center">
                  <Ionicons name="shirt" size={18} color={colors.orange} />
                </View>
                <View className="flex-1 ml-3">
                  <Text variant="heading" className="text-base">{row.name}</Text>
                  <Text variant="caption" className="mt-0.5">{row.count} bag{row.count === 1 ? "" : "s"} · {BAG_CUSTODY_LABEL[row.slowest]}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.inkMuted} />
              </Card>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
