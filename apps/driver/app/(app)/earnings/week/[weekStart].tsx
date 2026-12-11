import { RefreshControl, StyleSheet, View, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text } from "@rapidual/ui";
import { useEarningsReport } from "@/data/useEarningsReport";
import { BasePayRow, EarningsHeader, EarningsSkeleton, EarningsTabBar, EmptyEarnings, ErrorCard, HeroCard, OfflineBanner, tipsPerStopLabel } from "@/components/earnings/Chrome";
import { heroAccessibilityLabel, routeDayAccessibilityLabel } from "@/lib/earnings";
import { formatUsd } from "@/lib/money";
import { formatWeekdayDate, formatWeekSpan, weekEndOn } from "@/lib/earningsWeek";
import { earn } from "@/theme/earnings";

export default function PastWeekDetail() {
  const { weekStart: start = "" } = useLocalSearchParams<{ weekStart: string }>();
  const end = start ? weekEndOn(start) : start;
  const router = useRouter();
  const state = useEarningsReport(start, end);
  const days = [...(state.report?.days ?? [])].sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));
  const charged = days.reduce((sum, day) => sum + day.tipsChargedCents, 0);
  const stops = days.reduce((sum, day) => sum + day.stopsCompleted, 0);
  const per = tipsPerStopLabel(charged, stops);

  return (
    <SafeAreaView testID="earnings-week-detail" style={styles.screen} edges={["top"]}>
      <EarningsHeader title={start ? formatWeekSpan(start, end) : "Week"} onBack={() => router.back()} />
      {state.offline && state.report ? <OfflineBanner fetchedAt={state.fetchedAt} /> : null}
      {state.skeleton && !state.report ? (
        <View style={styles.pad}><EarningsSkeleton /></View>
      ) : state.phase === "error" && !state.report ? (
        <View style={styles.pad}><ErrorCard offline={state.offline} onRetry={() => void state.reload()} /></View>
      ) : (
        <FlashList
          testID="week-route-days"
          data={days}
          keyExtractor={(item) => item.serviceDate}
          refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void state.reload()} tintColor={earn.ink} />}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View>
              <Text style={styles.kicker}>Past week</Text>
              <HeroCard
                testID="tips-week-detail"
                eyebrow="TIPS CHARGED"
                cents={charged}
                muted={charged === 0}
                subhead={`${stops} stops completed${per ? ` · ${per.replace(" in tips per stop", " tips per completed stop")}` : ""}`}
                label={heroAccessibilityLabel("Tips charged", charged, days.reduce((sum, day) => sum + day.tipsChargedCount, 0))}
              />
              <BasePayRow />
              <Text style={styles.section}>ROUTE DAYS</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              testID={`route-day-${item.serviceDate}`}
              accessibilityRole="button"
              accessibilityLabel={routeDayAccessibilityLabel(item, "")}
              onPress={() => router.push(`/(app)/earnings/day/${item.serviceDate}`)}
              style={styles.row}
            >
              <View style={styles.flex}>
                <Text style={styles.title}>{formatWeekdayDate(item.serviceDate)}</Text>
                <Text style={styles.meta}>{item.stopsCompleted} stops completed</Text>
                {tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted) ? (
                  <Text style={styles.meta} maxFontSizeMultiplier={2}>{tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted)}</Text>
                ) : null}
              </View>
              <Text style={styles.amount} maxFontSizeMultiplier={2}>{formatUsd(item.tipsChargedCents)}</Text>
              <Ionicons name="chevron-forward" size={18} color={earn.ink3} importantForAccessibility="no" accessibilityElementsHidden />
            </Pressable>
          )}
          ListEmptyComponent={<EmptyEarnings title="No route days" body="This week has no completed stops or charged tips." />}
        />
      )}
      <EarningsTabBar current="earnings" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: earn.bg },
  pad: { flex: 1, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20, paddingBottom: 24 },
  kicker: { color: earn.ink3, fontSize: 13, marginBottom: 8 },
  section: { color: earn.ink3, fontSize: 12, fontWeight: "700", letterSpacing: 0.6, marginBottom: 8 },
  row: { minHeight: 72, flexDirection: "row", alignItems: "center" },
  flex: { flex: 1 },
  title: { color: earn.ink, fontSize: 17, fontWeight: "600" },
  meta: { color: earn.ink2, fontSize: 13, marginTop: 2 },
  amount: { color: earn.ink, fontSize: 19, fontWeight: "600", fontVariant: ["tabular-nums"], marginRight: 6 },
});
