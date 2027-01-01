import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Input, Text } from "@rapidual/ui";
import { callSupport } from "@/lib/reach";
import { BAG_CUSTODY_LABEL, type BagRow } from "@rapidual/utils";
import { SwipeToConfirm } from "@/staff/components/SwipeToConfirm";
import { failure } from "@/staff/lib/haptics";
import { useCare } from "@/lib/care";
import { BenchStages, CareChoices, FlagProblem, ReadyLine } from "@/staff/components/Bench";
import { RewashNote } from "@/staff/components/RewashNote";
import { useRewashes } from "@/staff/store/rewashes";
import { useBench, useBenchOrder } from "@/staff/store/bench";
import { usePlant } from "@/staff/data/plantNames";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";

const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

/** The same short number the customer sees on their order. */
export const orderTag = (orderId: string) => `#${orderId.slice(-4).toUpperCase()}`;

export type IntakeStep = "scan" | "count" | "wash" | "ready" | "waiting";

/** What this order needs next. An order moves together, so the slowest bag decides. */
export function intakeStep(bags: readonly BagRow[]): IntakeStep {
  if (bags.some((b) => b.custody === "picked_up")) return "scan";
  if (bags.some((b) => b.custody === "at_washhq")) return "count";
  if (bags.some((b) => b.custody === "counted")) return "wash";
  if (bags.some((b) => b.custody === "washing")) return "ready";
  return "waiting";
}

/** One order on the intake bench, with one action. */
export function IntakeOrder({ orderId }: { orderId: string }) {
  const bags = useOps((s) => s.world.bags).filter((b) => b.orderId === orderId);
  const known = usePlant((s) => s.orders.get(orderId)?.name);
  const name = useOps((s) => known ?? s.world.stops.find((stop) => stop.orderId === orderId)?.customerName ?? "Laundry order");
  const recordCount = useOps((s) => s.recordCount);
  const advanceBags = useOps((s) => s.advanceBags);
  const scanOut = useCare("outtake");
  const bench = useBenchOrder(orderId);
  const rewash = useRewashes((s) => s.notes.some((n) => n.orderId === orderId));
  const step = intakeStep(bags);
  const packed = bags.filter((b) => b.custody === "ready").length;
  const inHouse = bags.filter((b) => b.custody !== "tagged" && b.custody !== "picked_up").length;
  const missing = bags.filter((b) => b.custody === "picked_up");
  const [count, setCount] = useState(String(Math.max(1, inHouse)));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => { if (!touched) setCount(String(Math.max(1, inHouse))); }, [inHouse, touched]);

  const typed = Number(count);
  const valid = Number.isInteger(typed) && typed >= 1 && typed <= 40;
  const nudge = (by: number) => {
    setTouched(true);
    setCount(String(Math.min(40, Math.max(1, (valid ? typed : 1) + by))));
  };

  const charge = async () => {
    setBusy(true);
    setMessage(null);
    const result = await recordCount(orderId, typed);
    setBusy(false);
    if (!result.saved) failure();
    setMessage({ text: result.message ?? `${bagWord(typed)} counted. The customer is being charged.`, bad: !result.saved });
  };
  const advance = async (to: "washing" | "ready") => {
    setBusy(true);
    const problem = await advanceBags(orderId, to);
    setBusy(false);
    if (problem) failure();
    else if (useBench.getState().on) void useBench.getState().load();
    setMessage(problem ? { text: problem, bad: true } : null);
  };

  return (
    <Card elevated testID={`intake-order-${orderId}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ columnGap: 12 }}>
        <Text variant="heading" style={{ flexShrink: 1 }}>{name} · {orderTag(orderId)}</Text>
        <Text variant="label" testID="intake-progress">{step === "scan" ? `${inHouse} of ${bags.length} in` : bagWord(bags.length)}</Text>
      </View>

      {bench && step !== "scan" ? <BenchStages at={step === "waiting" ? 2 : step === "ready" ? 1 : 0} /> : null}
      <RewashNote orderId={orderId} />
      <CareChoices orderId={orderId} />

      {step === "scan" ? (
        <View className="mt-3">
          <Text variant="body">Scan {missing.length === 1 ? "1 more bag" : `${missing.length} more bags`}</Text>
          {missing.map((bag) => (
            <View key={bag.id} className="flex-row items-center mt-2">
              <Ionicons name="qr-code" size={16} color={colors.inkMuted} />
              <Text variant="caption" className="ml-2">{bag.tagId}</Text>
            </View>
          ))}
          {inHouse > 0 ? (
            <View className="mt-3" testID="intake-missing">
              <Text variant="caption">{`Can't find ${missing.length === 1 ? "it" : "one"}? Ask the driver to look in the car. This order waits until every bag is in.`}</Text>
              <Button title="It's really missing. Call us" variant="ghost" size="md" testID="intake-call" onPress={callSupport} />
            </View>
          ) : null}
        </View>
      ) : null}

      {step === "count" ? (
        <View className="mt-4">
          <Text variant="body" className="mb-3">Count the bags on the bench.</Text>
          <View className="flex-row items-end gap-3 mb-2">
            <Pressable onPress={() => nudge(-1)} accessibilityRole="button" accessibilityLabel="One fewer" testID="bag-count-less" className="w-14 h-14 mb-4 rounded-full bg-navy-600 border border-line items-center justify-center active:opacity-70">
              <Ionicons name="remove" size={24} color={colors.ink} />
            </Pressable>
            <View className="flex-1">
              <Input testID="bag-count-input" label="Bags counted" value={count} onChangeText={(value) => { setTouched(true); setCount(value); }} keyboardType="number-pad" />
            </View>
            <Pressable onPress={() => nudge(1)} accessibilityRole="button" accessibilityLabel="One more" testID="bag-count-more" className="w-14 h-14 mb-4 rounded-full bg-navy-600 border border-line items-center justify-center active:opacity-70">
              <Ionicons name="add" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <SwipeToConfirm testID="bag-count-submit" label={valid ? (rewash ? `Swipe to count ${bagWord(typed)}` : `Swipe to charge ${bagWord(typed)}`) : "Enter 1 to 40 bags"} disabled={!valid} busy={busy} onConfirm={() => void charge()} />
        </View>
      ) : null}
      {step === "wash" ? <Button title="Start washing" testID="start-wash" className="mt-4" loading={busy} onPress={() => void advance("washing")} /> : null}
      {step === "ready" && scanOut ? <Text variant="body" className="mt-3" testID="pack-progress">{packed} of {bagWord(bags.length)} packed. Scan each clean bag in Scan out.</Text> : null}
      {step === "ready" ? <Button title={scanOut ? "Tags won't scan? Mark them all clean" : "Clean and ready to go back"} variant={scanOut ? "ghost" : "primary"} testID="mark-ready" className="mt-4" loading={busy} onPress={() => void advance("ready")} /> : null}
      {step === "waiting" ? bench?.readyAt ? <ReadyLine orderId={orderId} /> : <Text variant="caption" className="mt-3">{bags[0] ? BAG_CUSTODY_LABEL[bags[0].custody] : "No bags on this order."}</Text> : null}

      {inHouse > 0 ? <FlagProblem orderId={orderId} /> : null}

      {message ? (
        <Text testID="ops-message" accessibilityRole="alert" className={`mt-3 text-sm ${message.bad ? "text-danger" : "text-ink"}`}>{message.text}</Text>
      ) : null}
    </Card>
  );
}
