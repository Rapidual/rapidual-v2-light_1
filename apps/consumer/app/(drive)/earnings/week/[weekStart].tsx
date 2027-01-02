import { RefreshControl, StyleSheet, View, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { typeScale, Text, useScrollEnd } from "@rapidual/ui";
import { useEarningsReport } from "@/staff/data/useEarningsReport";
import { PayRow, EarningsHeader, EarningsSkeleton, EmptyEarnings, ErrorCard, HeroCard, OfflineBanner, tipsPerStopLabel } from "@/staff/components/earnings/Chrome";
import { heroAccessibilityLabel, routeDayAccessibilityLabel, stopsDone } from "@/staff/lib/earnings";
import { formatUsd } from "@/staff/lib/money";
import { dayLabel, daySpanLabel } from "@rapidual/shared";
import { weekEndOn } from "@/staff/lib/earningsWeek";
import { ocToday } from "@/staff/lib/ocDate";
import { themed, useColors } from "@/theme/tokens";
import { useGoBack } from "@/hooks/useGoBack";

export default function PastWeekDetail() {
  const colors = useColors();
  const styles = useStyles();
  const goBack = useGoBack("/(drive)/earnings");
  const scrollEnd = useScrollEnd();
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
      <EarningsHeader title={start ? daySpanLabel(start, end) : "Week"} onBack={goBack} />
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
          refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void state.reload()} tintColor={colors.ink} />}
          contentContainerStyle={[styles.list, { paddingBottom: scrollEnd }]}
          ListHeaderComponent={
            <View>
              <Text style={styles.kicker}>{end >= ocToday() ? "This week" : "Past week"}</Text>
              <HeroCard
                testID="tips-week-detail"
                eyebrow="TIPS CHARGED"
                cents={charged}
                muted={charged === 0}
                subhead={`${stopsDone(stops)}${per ? ` · ${per.replace(" in tips per stop", " tips per completed stop")}` : ""}`}
                label={heroAccessibilityLabel("Tips charged", charged, days.reduce((sum, day) => sum + day.tipsChargedCount, 0))}
              />
              <PayRow />
              <Text style={styles.section}>ROUTE DAYS</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              testID={`route-day-${item.serviceDate}`}
              accessibilityRole="button"
              accessibilityLabel={routeDayAccessibilityLabel(item, "")}
              onPress={() => router.push(`/(drive)/earnings/day/${item.serviceDate}`)}
              style={styles.row}
            >
              <View style={styles.flex}>
                <Text style={styles.title}>{dayLabel(item.serviceDate)}</Text>
                <Text style={styles.meta}>{stopsDone(item.stopsCompleted)}</Text>
                {tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted) ? (
                  <Text style={styles.meta} maxFontSizeMultiplier={2}>{tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted)}</Text>
                ) : null}
              </View>
              <Text style={styles.amount} maxFontSizeMultiplier={2}>{formatUsd(item.tipsChargedCents)}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.ink3} importantForAccessibility="no" accessibilityElementsHidden />
            </Pressable>
          )}
          ListEmptyComponent={<EmptyEarnings title="No route days" body="This week has no completed stops or charged tips." />}
        />
      )}
    </SafeAreaView>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pad: { flex: 1, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20 },
  kicker: { color: colors.ink3, ...typeScale.footnote, marginBottom: 8 },
  section: { color: colors.ink3, ...typeScale.caption, fontWeight: "700", letterSpacing: 0.6, marginBottom: 8 },
  row: { minHeight: 72, flexDirection: "row", alignItems: "center" },
  flex: { flex: 1 },
  title: { color: colors.ink, ...typeScale.headline, fontWeight: "600" },
  meta: { color: colors.ink2, ...typeScale.footnote, marginTop: 2 },
  amount: { color: colors.ink, ...typeScale.headline, fontWeight: "600", fontVariant: ["tabular-nums"], marginRight: 6 },
}));
