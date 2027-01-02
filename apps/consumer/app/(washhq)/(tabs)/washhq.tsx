import { useCallback, useState } from "react";
import { AppState, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Card, Text, useScrollEnd } from "@rapidual/ui";
import type { BagRow } from "@rapidual/utils";
import { BagScanner } from "@/staff/components/BagScanner";
import { MissingBags } from "@/staff/components/MissingBags";
import { useMissingRefresh } from "@/staff/store/missing";
import { IntakeOrder, intakeStep, orderTag, type IntakeStep } from "@/staff/components/IntakeOrder";
import { ScanOut } from "@/staff/components/ScanOut";
import { Segments } from "@/admin/parts";
import { useCare } from "@/lib/care";
import { failure, success } from "@/staff/lib/haptics";
import { useBench, useBenchRefresh } from "@/staff/store/bench";
import { usePlant } from "@/staff/data/plantNames";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";

const WAYS = [{ id: "in", label: "Scan in" }, { id: "out", label: "Scan out" }] as const;

const STEP_LABEL: Record<IntakeStep, string> = {
  scan: "Bags still to scan",
  count: "Count and charge",
  wash: "Ready to wash",
  ready: "Washing",
  waiting: "Waiting for the driver",
};
/** The words on the bench, once it's on. */
const BENCH_LABEL: Partial<Record<IntakeStep, string>> = { count: "Received, count it", wash: "Received, ready to wash", waiting: "Ready to go back" };
const STEP_ORDER: IntakeStep[] = ["count", "scan", "wash", "ready", "waiting"];

/** Orders with a bag in the building or on its way in. */
export function ordersInPlant(bags: readonly BagRow[]): { orderId: string; bags: BagRow[]; step: IntakeStep }[] {
  const byOrder = new Map<string, BagRow[]>();
  for (const bag of bags) {
    if (bag.custody === "tagged" || bag.custody === "out_for_delivery" || bag.custody === "delivered") continue;
    byOrder.set(bag.orderId, [...(byOrder.get(bag.orderId) ?? []), bag]);
  }
  return [...byOrder.entries()]
    .map(([orderId, list]) => ({ orderId, bags: list, step: intakeStep(list) }))
    .sort((a, b) => STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step));
}

const EVERY_MS = 20_000;
export const foundWords = (found: { late: boolean }): string => (found.late ? "That's a missing bag. Its order already went back, so wash it and keep it here." : "That's a missing bag. It's back on its order.");
const bagCount = (orders: readonly { bags: readonly BagRow[] }[]) => { const n = orders.reduce((sum, o) => sum + o.bags.length, 0); return `${n} ${n === 1 ? "bag" : "bags"}`; };

/** Scan first. Each scan checks the bag in and brings its order to the top. */
export default function Intake() {
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const hydrate = useOps((s) => s.hydrate);
  const error = useOps((s) => s.error);
  const world = useOps((s) => s.world);
  const intakeScan = useOps((s) => s.intakeScan);
  const bench = useBench();
  useBenchRefresh(EVERY_MS);
  useMissingRefresh(EVERY_MS);
  const [current, setCurrent] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const scanOut = useCare("outtake");
  const [way, setWay] = useState<"in" | "out">("in");

  const orders = ordersInPlant(world.bags);
  const plant = usePlant((s) => s.orders);
  const nameOf = (orderId: string) => plant.get(orderId)?.name ?? world.stops.find((s) => s.orderId === orderId)?.customerName ?? "Laundry order";
  const others = orders.filter((o) => o.orderId !== current);

  // Still in a driver's car, every bag of it.
  const coming = others.filter((o) => o.bags.every((b) => b.custody === "picked_up"));
  const here = others.filter((o) => !coming.includes(o));
  // Bags get picked up and scanned on other phones all day.
  useFocusEffect(useCallback(() => {
    const every = setInterval(() => { if (AppState.currentState === "active") void hydrate(); }, EVERY_MS);
    return () => clearInterval(every);
  }, [hydrate]));
  const row = ({ orderId, bags, step }: (typeof orders)[number]) => {
    const scanned = bags.filter((b) => b.custody !== "picked_up").length;
    const flagged = bench.orders.find((o) => o.orderId === orderId)?.flags.some((f) => !f.resolved) ?? false;
    const says = step !== "scan" ? (bench.on ? BENCH_LABEL[step] : undefined) ?? STEP_LABEL[step] : scanned === 0 ? "In a driver's car" : `${scanned} of ${bags.length} scanned in`;
    return (
      <Pressable key={orderId} testID={`washhq-order-${orderId}`} accessibilityRole="button" accessibilityLabel={`${nameOf(orderId)}, ${orderTag(orderId)}, ${bags.length} ${bags.length === 1 ? "bag" : "bags"}, ${says}${flagged ? ", flagged" : ""}`} onPress={() => router.push(`/(washhq)/washhq/${orderId}`)} className="active:opacity-80">
        <Card className="mb-3 flex-row items-center">
          <View className="flex-1">
            <Text variant="heading" className="text-base">{nameOf(orderId)} · {orderTag(orderId)}</Text>
            <Text variant="caption" className="mt-0.5">{bags.length} {bags.length === 1 ? "bag" : "bags"} · {says}</Text>
          </View>
          {flagged ? <Ionicons name="flag" size={18} color={colors.danger} style={{ marginRight: 8 }} /> : null}
          <Ionicons name="chevron-forward" size={18} color={colors.inkMuted} />
        </Card>
      </Pressable>
    );
  };

  const onScan = async (code: string) => {
    const tag = code.trim().toUpperCase();
    const bag = world.bags.find((b) => b.tagId.toUpperCase() === tag);
    const problem = await intakeScan(tag);
    // A bag already checked in still opens its order, so a rescan finds it.
    if (bag) setCurrent(bag.orderId);
    if (problem) failure();
    else success();
    const found = problem ? null : useOps.getState().found;
    setNotice({ text: problem ?? (found ? foundWords(found) : `${tag} is in`), bad: problem !== null });
  };
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([hydrate(), bench.load()]);
    setRefreshing(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd, width: "100%", maxWidth: 760, alignSelf: "center" }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.ink} />}
      >
        {scanOut ? <View className="mt-2"><Segments label="Which way" options={WAYS} value={way} onChange={setWay} /></View> : null}
        <Text variant="title" className="mt-2 mb-4">{way === "out" ? "Scan clean bags out" : "Scan bags in"}</Text>
        {error ? <Text accessibilityRole="alert" className="text-danger mb-3">{error}</Text> : null}
        {scanOut && way === "out" ? <ScanOut /> : <>
        <BagScanner onScan={(code) => void onScan(code)} />
        {notice ? (
          <View className="flex-row items-center mt-3" accessible accessibilityRole="alert" accessibilityLabel={notice.text} testID="scan-notice">
            <Ionicons name={notice.bad ? "alert-circle" : "checkmark-circle"} size={20} color={notice.bad ? colors.danger : colors.success} />
            <Text className={`ml-2 flex-1 ${notice.bad ? "text-danger" : "text-ink"}`}>{notice.text}</Text>
          </View>
        ) : null}

        {current ? <View className="mt-4"><IntakeOrder key={current} orderId={current} /></View> : null}

        <MissingBags />

        {others.length === 0 ? (
          <Card className="mt-6" testID="intake-empty">
            <Text variant="heading" className="text-base">{current ? "Nothing else here" : "No bags yet"}</Text>
            <Text variant="caption" className="mt-1">Bags show up once a driver picks them up.</Text>
          </Card>
        ) : null}
        {coming.length > 0 ? <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3" testID="intake-coming">{`On the way in, ${bagCount(coming)}`}</Text> : null}
        {coming.map(row)}
        {here.length > 0 ? <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3">{`At WashHQ, ${bagCount(here)}`}</Text> : null}
        {here.map(row)}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}
