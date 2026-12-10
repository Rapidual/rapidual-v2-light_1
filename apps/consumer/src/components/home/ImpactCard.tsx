import { useEffect, useState } from "react";
import { View, Pressable, AccessibilityInfo } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Text, useTheme } from "@rapidual/ui";
import type { ImpactSnapshot } from "@/data/repo";
import type { ImpactStatus } from "@/store/impact";

export function ImpactCard({
  status,
  snapshot,
  onRetry,
  onDetails,
}: {
  status: ImpactStatus;
  snapshot: ImpactSnapshot | null;
  onRetry: () => void;
  onDetails: () => void;
}) {
  const { colors } = useTheme();
  if (status === "error" || (status === "ready" && !snapshot)) {
    return (
      <View className="mt-4 p-4 rounded-3xl bg-surface border border-line" accessibilityRole="alert">
        <View className="flex-row items-center">
          <Ionicons name="leaf" size={16} color={colors.ink3} />
          <Text variant="eyebrow" className="ml-2">Your impact</Text>
        </View>
        <View className="flex-row mt-3">
          <Ionicons name="warning" size={20} color={colors.danger} />
          <View className="flex-1 ml-2">
            <Text variant="headline" className="text-danger">Couldn't load your impact</Text>
            <Text variant="footnote" className="mt-1">Check your connection and try again. Your bags and orders aren't affected.</Text>
          </View>
        </View>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Try again"
          testID="impact-retry"
          className="mt-4 rounded-2xl bg-surface-2 flex-row items-center justify-center"
          style={{ minHeight: 44 }}
        >
          <Ionicons name="refresh" size={16} color={colors.ink} />
          <Text variant="headline" className="ml-2">Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (status !== "ready" || !snapshot) return <ImpactSkeleton />;

  const fresh = snapshot.ordersCounted === 0 && snapshot.bagsWashed === 0 && snapshot.storeStopsShared === 0;
  const milesReady = snapshot.depotConfigured && snapshot.milesSaved != null && snapshot.co2Kg != null;
  const summary = fresh
    ? "Your impact. Your first pickup starts your impact. 0 bags washed. 0 store stops on your routes. Miles saved and CO2 avoided are coming once the WashHQ depot is set."
    : `Your impact. ${snapshot.bagsWashed} bags washed. ${snapshot.storeStopsShared} store stops on your routes. ${milesReady ? `${snapshot.milesSaved} miles saved. ${snapshot.co2Kg} kilograms of CO2 avoided.` : "Miles saved and CO2 avoided are coming once the WashHQ depot is set."}`;

  return (
    <View className="mt-4">
      <LinearGradient colors={[colors.primary, colors.primaryPressed]} style={{ borderRadius: 24, padding: 16 }}>
        <View className="flex-row items-center">
          <Ionicons name="leaf" size={16} color={colors.accent} />
          <Text variant="eyebrow" className="ml-2 flex-1" style={{ color: colors.onPrimary }}>Your impact</Text>
        </View>
        <View accessible accessibilityLabel={summary} className="mt-3">
          {fresh ? (
            <Text variant="title2" style={{ color: colors.onPrimary }} className="mb-3">Your first pickup starts your impact</Text>
          ) : null}
          <View className="flex-row gap-3">
            <Metric
              value={String(snapshot.bagsWashed)}
              label="Bags washed"
              source={fresh ? "after your first count" : "counted at WashHQ"}
            />
            <Metric
              value={String(snapshot.storeStopsShared)}
              label="Store stops on your routes"
              source={fresh ? "after your first route day" : "store pickups on your laundry days"}
            />
          </View>
          <View className="flex-row gap-3 mt-3">
            <Placeholder title="Miles saved" body={milesReady ? `${snapshot.milesSaved} mi` : "Coming once the WashHQ depot is set"} />
            <Placeholder title="CO₂ avoided" body={milesReady ? `${snapshot.co2Kg} kg` : "Coming once the WashHQ depot is set"} />
          </View>
          <Text variant="caption" className="mt-3" style={{ color: colors.onPrimary }}>
            Measured from counted orders
          </Text>
        </View>
        <View className="flex-row justify-end" style={{ marginTop: -22 }}>
          <Pressable onPress={onDetails} accessibilityRole="button" accessibilityLabel="How it's calculated" testID="impact-how" hitSlop={8}>
            <Text variant="caption" style={{ color: colors.onPrimary, textDecorationLine: "underline" }}>How it's calculated</Text>
          </Pressable>
        </View>
        <Pressable
          onPress={onDetails}
          accessibilityRole="button"
          accessibilityLabel="Impact details"
          testID="impact-details"
          hitSlop={8}
          className="absolute right-4 top-4 flex-row items-center"
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text variant="footnote" style={{ color: colors.onPrimary }}>Details</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.onPrimary} />
        </Pressable>
      </LinearGradient>
    </View>
  );
}

function Metric({ value, label, source }: { value: string; label: string; source: string }) {
  const { colors } = useTheme();
  return (
    <View className="flex-1 p-3" style={{ borderRadius: 16, backgroundColor: "rgba(255,255,255,0.09)" }}>
      <Text style={{ color: colors.onPrimary, fontSize: 34, lineHeight: 40, fontWeight: "700", fontVariant: ["tabular-nums"] }} maxFontSizeMultiplier={2}>{value}</Text>
      <Text variant="footnote" style={{ color: colors.onPrimary }}>{label}</Text>
      <Text variant="caption" style={{ color: colors.onPrimary }}>{source}</Text>
    </View>
  );
}

function Placeholder({ title, body }: { title: string; body: string }) {
  const { colors } = useTheme();
  return (
    <View className="flex-1 p-3" style={{ borderRadius: 16, borderWidth: 1, borderStyle: "dashed", borderColor: colors.onPrimary }}>
      <View className="flex-row items-center">
        <Ionicons name="time" size={12} color={colors.onPrimary} />
        <Text variant="footnote" className="ml-1" style={{ color: colors.onPrimary }}>{title}</Text>
      </View>
      <Text variant="caption" className="mt-1" style={{ color: colors.onPrimary }}>{body}</Text>
    </View>
  );
}

function ImpactSkeleton() {
  const { colors } = useTheme();
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
  }, []);
  return (
    <View
      accessibilityLabel="Loading your impact"
      accessibilityState={{ busy: true }}
      className="mt-4 p-4"
      style={{ borderRadius: 24, backgroundColor: colors.primary, opacity: reduce ? 1 : 0.92 }}
    >
      <View className="h-3 w-24 rounded" style={{ backgroundColor: "rgba(255,255,255,0.16)" }} />
      <View className="flex-row gap-3 mt-4">
        <View className="flex-1 h-24 rounded-2xl" style={{ backgroundColor: "rgba(255,255,255,0.12)" }} />
        <View className="flex-1 h-24 rounded-2xl" style={{ backgroundColor: "rgba(255,255,255,0.12)" }} />
      </View>
      <View className="flex-row gap-3 mt-3">
        <View className="flex-1 h-16 rounded-2xl" style={{ backgroundColor: "rgba(255,255,255,0.08)" }} />
        <View className="flex-1 h-16 rounded-2xl" style={{ backgroundColor: "rgba(255,255,255,0.08)" }} />
      </View>
    </View>
  );
}
