import { useEffect, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, Card, Input, Text } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { BagScanner } from "@/components/BagScanner";
import { useOps } from "@/store/manifest";

export default function WashOrder() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const router = useRouter();
  const bags = useOps((s) => s.world.bags.filter((b) => b.orderId === orderId));
  const name = useOps((s) => s.world.stops.find((stop) => stop.orderId === orderId)?.customerName ?? "Laundry order");
  const intakeScan = useOps((s) => s.intakeScan);
  const recordCount = useOps((s) => s.recordCount);
  const advanceBags = useOps((s) => s.advanceBags);
  const [scanning, setScanning] = useState(false);
  const suggested = String(Math.max(1, bags.filter((b) => b.custody === "at_washhq").length || bags.length));
  const [count, setCount] = useState(suggested);
  const [countTouched, setCountTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const atPlant = bags.filter((b) => b.custody === "at_washhq").length;
  useEffect(() => {
    if (!countTouched) setCount(suggested);
  }, [suggested, countTouched]);
  const pickedUp = bags.some((b) => b.custody === "picked_up");
  const canWash = bags.some((b) => b.custody === "counted");
  const canReady = bags.some((b) => b.custody === "washing");

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    const err = await work();
    setBusy(false);
    setMessage(err);
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-row items-center">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <View className="ml-2 flex-1">
          <Text variant="label">INTAKE</Text>
          <Text variant="title">{name}</Text>
        </View>
      </View>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-10">
        <Card className="mt-4">
          {bags.length === 0 ? <Text variant="caption">No bag tags on this order.</Text> : null}
          {bags.map((bag) => (
            <View key={bag.id} className="flex-row items-center py-2">
              <Ionicons name="qr-code" size={16} color={colors.orange} />
              <Text variant="body" className="ml-3 flex-1 text-sm">{bag.tagId}</Text>
              <Text variant="caption">{BAG_CUSTODY_LABEL[bag.custody]}</Text>
            </View>
          ))}
        </Card>

        {message ? <Text testID="ops-message" className="text-primary text-sm mt-4">{message}</Text> : null}

        {scanning ? (
          <View className="mt-4">
            <BagScanner
              onScan={(code) => void run(async () => intakeScan(code))}
              onClose={() => setScanning(false)}
            />
          </View>
        ) : pickedUp ? (
          <Button title="Scan bag in" testID="scan-bag-in" className="mt-4" onPress={() => setScanning(true)} />
        ) : null}

        {atPlant > 0 ? (
          <View className="mt-4">
            <Input testID="bag-count-input" label="Bags counted" value={count} onChangeText={(value) => { setCountTouched(true); setCount(value); }} keyboardType="number-pad" />
            <Button
              title={busy ? "Recording…" : "Record count and charge"}
              testID="bag-count-submit"
              loading={busy}
              onPress={() => void run(() => recordCount(orderId, Number(count)))}
            />
            <Text variant="caption" className="mt-2">
              This calls stripe-record-bag-count. The card is charged for the ladder, and the order is marked paid only after the webhook checks the amount.
            </Text>
          </View>
        ) : null}

        {canWash ? (
          <Button title="Start wash" testID="bag-count-result" variant="secondary" className="mt-4" onPress={() => void run(() => advanceBags(orderId, "washing"))} />
        ) : null}
        {canReady ? (
          <Button title="Mark ready for delivery" variant="secondary" className="mt-3" onPress={() => void run(() => advanceBags(orderId, "ready"))} />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
