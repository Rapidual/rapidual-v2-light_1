import { useCallback, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { space, Text, useTheme } from "@rapidual/ui";
import { ManifestMap } from "@/staff/components/map/ManifestMap";
import { usableFix } from "@/staff/components/map/projection";
import { fetchTripPay } from "@/staff/data/pay";
import { useEarningsReport } from "@/staff/data/useEarningsReport";
import { formatUsd } from "@/staff/lib/money";
import { ocToday } from "@/staff/lib/ocDate";

/** The map, a status at the top, and a panel floating at the bottom. */
export function DriverHome({
  driver,
  status,
  detail,
  topRight,
  children,
}: {
  driver: { lat: number; lng: number } | null;
  status: string;
  detail?: string | null;
  topRight?: ReactNode;
  children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const [panel, setPanel] = useState(0);
  return (
    <View className="flex-1 bg-bg" testID="driver-home">
      <View className="absolute top-0 left-0 right-0 bottom-0" accessible accessibilityRole="image" accessibilityLabel={driver ? "Map centered on you" : "Map of Newport Beach"}>
        <ManifestMap stops={[]} driver={usableFix(driver) ? driver : null} fill coveredBottom={panel} />
      </View>
      <SafeAreaView edges={["top"]} className="flex-1" pointerEvents="box-none">
        <View className="flex-row flex-wrap items-center justify-between px-4 pt-2" style={{ gap: space[2] }} pointerEvents="box-none">
          <View className="rounded-2xl bg-surface border border-line px-4 py-3" style={{ maxWidth: "100%" }} accessible accessibilityRole="header">
            <Text variant="headline" testID="shift-status">{status}</Text>
            {detail ? <Text variant="footnote" className="mt-0.5">{detail}</Text> : null}
          </View>
          {topRight}
        </View>
        <View className="flex-1" pointerEvents="none" />
        <View
          className="mx-3 mb-3 rounded-3xl bg-surface border border-line overflow-hidden"
          style={{ maxHeight: height * 0.62 }}
          onLayout={(e) => setPanel(Math.round(e.nativeEvent.layout.height) + space[3])}
        >
          <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: space[4] }}>{children}</ScrollView>
        </View>
      </SafeAreaView>
    </View>
  );
}

/** Tips and trips the server has recorded for today, with what they came from. */
export function TodayEarnings() {
  const router = useRouter();
  const { colors } = useTheme();
  const today = ocToday();
  const { report, phase, reload } = useEarningsReport(today, today);
  // Undefined while it loads. Null when it didn't, and then the total says what's missing.
  const [trip, setTrip] = useState<{ cents: number; trips: number } | null | undefined>(undefined);
  const loadTrips = useCallback(() => { void fetchTripPay(today, today).then(setTrip); }, [today]);
  useFocusEffect(loadTrips);
  const failed = phase === "error" && !report;
  const stops = report?.days.reduce((sum, day) => sum + day.stopsCompleted, 0) ?? 0;
  const tips = report?.days.reduce((sum, day) => sum + day.tipsChargedCount, 0) ?? 0;
  const tipCents = report?.days.reduce((sum, day) => sum + day.tipsChargedCents, 0) ?? null;
  const amount = tipCents === null || trip === undefined ? null : formatUsd(tipCents + (trip?.cents ?? 0));
  const from = [`${stops} ${stops === 1 ? "stop" : "stops"}`, trip && trip.trips > 0 ? `${trip.trips} ${trip.trips === 1 ? "trip" : "trips"}` : null, `${tips} ${tips === 1 ? "tip" : "tips"}`].filter(Boolean).join(" · ");
  const line = trip === null ? "Tips only. Trips didn't load." : from;
  return (
    <Pressable
      testID="today-earnings"
      accessibilityRole="button"
      accessibilityLabel={failed ? "Today's earnings didn't load. Try again" : `Today's earnings, ${amount ?? "loading"}, ${line}`}
      onPress={() => { if (failed) { void reload(); loadTrips(); } else router.push("/(drive)/earnings"); }}
      className="items-center pb-4 active:opacity-80"
    >
      <Text variant="subhead" className="text-center">Today's earnings</Text>
      {failed ? (
        <Text variant="body" className="mt-1 text-primary">Didn't load. Try again</Text>
      ) : amount === null ? (
        <View testID="today-earnings-loading" style={{ width: 120, height: 48, borderRadius: 12, backgroundColor: colors.surface2 }} />
      ) : (
        <>
          <Text variant="metric" testID="today-earnings-amount">{amount}</Text>
          <Text variant="footnote" className="text-center">{line}</Text>
        </>
      )}
    </Pressable>
  );
}
