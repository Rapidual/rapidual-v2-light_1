import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Card, Text, useLargeText } from "@rapidual/ui";
import { stageLabel } from "@rapidual/utils";
import { clockLabel, type OrderStage } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import type { ActivityItem } from "@/data/activityTypes";
import { fetchLiveOrder } from "@/data/repo";
import { countedChargeTitle } from "@/data/countedCharge";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { watchOrder } from "@/lib/orderChannel";
import { progressSteps, remainingText, type LiveOrder } from "@/lib/liveOrder";

/** Before the record loads (or with no backend), show what the Activity feed already knows. */
function fromItem(item: ActivityItem): LiveOrder {
  return {
    id: item.id,
    stage: (item.stage as OrderStage) ?? "washing",
    bags: item.bags ?? 1,
    scheduledFor: null,
    address: null,
    driver: null,
    stepTimes: {},
  };
}

function Action({ icon, label, onPress, primary }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; primary?: boolean }) {
  const colors = useColors();
  const large = useLargeText();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{ minHeight: 44 }}
      className={`${large ? "" : "flex-1 "}flex-row items-center justify-center rounded-xl py-2.5 active:opacity-80 ${primary ? "bg-orange-500" : "bg-navy-600 border border-navy-500"}`}
    >
      <Ionicons name={icon} size={15} color={primary ? colors.onPrimary : colors.ink} />
      <Text className={`text-sm font-semibold ml-1.5 ${primary ? "text-on-primary" : "text-ink"}`}>{label}</Text>
    </Pressable>
  );
}

/**
 * The original web app's live order card on Activity: status, time left,
 * address, bags, pickup time, driver, Track / Report / Bag tags, and the
 * Order Progress steps with the time each was reached.
 * Stage, driver and times come from the order, its address and WashHQ's bag scans.
 */
export function LiveOrderCard({ item }: { item: ActivityItem }) {
  const large = useLargeText();
  const colors = useColors();
  const router = useRouter();
  const [order, setOrder] = useState<LiveOrder>(() => fromItem(item));

  useEffect(() => {
    setOrder(fromItem(item));
    let cancelled = false;
    void fetchLiveOrder(item.id).then((o) => {
      if (o && !cancelled) setOrder(o);
    });
    return () => {
      cancelled = true;
    };
  }, [item]);

  // Stage changes from WashHQ and the driver arrive as they happen.
  useEffect(() => {
    let cancelled = false;
    const stop = watchOrder(item.id, () => {
      void fetchLiveOrder(item.id).then((o) => {
        if (o && !cancelled) setOrder(o);
      });
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [item.id]);
  const counted = useCountedCharge(item.id);

  const remaining = remainingText(order.stage, order.driver);
  const steps = progressSteps(order.stage, order.stepTimes);

  return (
    <Card elevated className="mb-4" accessibilityLabel="Live order">
      <View className="flex-row items-start">
        <View className="w-12 h-12 rounded-2xl items-center justify-center bg-orange-500/15">
          <Ionicons name="shirt" size={22} color={colors.orange} />
        </View>
        <View className="flex-1 ml-3">
          <Text variant="heading" className="text-base">Laundry Pickup</Text>
          <View className="flex-row flex-wrap items-center mt-1">
            <View className="rounded-2xl bg-orange-500/15 px-2.5 py-0.5" style={{ maxWidth: "100%" }}>
              <Text className="text-orange-400 text-xs font-bold">{stageLabel(order.stage)}</Text>
            </View>
            {remaining ? <Text variant="caption" className="ml-2">{remaining}</Text> : null}
          </View>
        </View>
      </View>

      <View className="mt-3 gap-1.5">
        {order.address ? (
          <View className="flex-row items-center">
            <Ionicons name="location-outline" size={14} color={colors.inkMuted} />
            <Text variant="caption" className="ml-1.5 flex-1">{order.address}</Text>
          </View>
        ) : null}
        <View className="flex-row flex-wrap items-center">
          <Ionicons name="bag-handle-outline" size={14} color={colors.inkMuted} />
          <Text variant="caption" className="ml-1.5">{order.bags} {order.bags === 1 ? "bag" : "bags"}</Text>
          {order.scheduledFor ? (
            <View className={`flex-row items-center ${large ? "" : "ml-3"}`} style={{ maxWidth: "100%" }}>
              <Ionicons name="time-outline" size={14} color={colors.inkMuted} />
              <Text variant="caption" className="ml-1.5 shrink">Pickup {clockLabel(order.scheduledFor)}</Text>
            </View>
          ) : null}
        </View>
        {order.driver ? (
          <View className="flex-row items-center">
            <Ionicons name="person-circle-outline" size={14} color={colors.inkMuted} />
            <Text variant="caption" className="ml-1.5 flex-1">
              Driver: {order.driver.name}{order.driver.vehicle ? ` · ${order.driver.vehicle}` : ""}
            </Text>
          </View>
        ) : null}
        {counted ? (
          <Pressable
            onPress={() => router.push(`/receipt/${order.id}`)}
            accessibilityRole="button"
            accessibilityLabel={`${countedChargeTitle(counted)}. View receipt`}
            testID="live-counted-charge"
            className="flex-row items-center active:opacity-70"
          >
            <Ionicons name="receipt-outline" size={14} color={colors.inkMuted} />
            <Text variant="caption" className="ml-1.5 flex-1">{countedChargeTitle(counted)}</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      <View className={`${large ? "" : "flex-row "}gap-2 mt-3`}>
        <Action icon="navigate" label="Track" primary onPress={() => router.push(`/track?id=${order.id}`)} />
        <Action icon="alert-circle-outline" label="Report" onPress={() => router.push(`/report/${order.id}`)} />
        <Action icon="qr-code" label="Bag tags" onPress={() => router.push(`/bag-tags/${order.id}`)} />
      </View>

      <View className="mt-4 pt-3 border-t border-navy-600/60">
        <Text variant="label" className="mb-2">Order Progress</Text>
        {steps.map((s) => (
          <View key={s.stage} className="flex-row items-center py-1" accessibilityLabel={`${s.label}, ${s.state}`}>
            <Ionicons
              name={s.state === "done" ? "checkmark-circle" : s.state === "current" ? "radio-button-on" : "ellipse-outline"}
              size={16}
              color={s.state === "todo" ? colors.inkFaint : s.state === "current" ? colors.orange : colors.success}
            />
            <View className={`flex-1 ml-2 ${large ? "" : "flex-row items-center"}`}>
              <Text className={`${large ? "" : "flex-1 "}text-sm ${s.state === "todo" ? "text-ink-faint" : "text-ink"} ${s.state === "current" ? "font-semibold" : ""}`}>{s.label}</Text>
              {s.at ? <Text variant="caption">{clockLabel(s.at)}</Text> : null}
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}
