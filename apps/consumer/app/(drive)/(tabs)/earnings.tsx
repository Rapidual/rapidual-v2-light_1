import { useEffect, useMemo, useState, type ReactElement } from "react";
import { Pressable, RefreshControl, StyleSheet, View, type RefreshControlProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { radius, typeScale, Text, useScrollEnd } from "@rapidual/ui";
import { useEarningsReport } from "@/staff/data/useEarningsReport";
import {
  PayRow,
  EarningsHeader,
  EarningsSkeleton,
  EmptyEarnings,
  ErrorCard,
  HeroCard,
  OfflineBanner,
  PendingStrip,
  PeriodControl,
  TipRow,
  tipsPerStopLabel,
} from "@/staff/components/earnings/Chrome";
import { heroAccessibilityLabel, routeDayAccessibilityLabel, sumCharged, sumPending, sumStops, tipsInReport, type EarningDay, stopsDone } from "@/staff/lib/earnings";
import { formatUsd } from "@/staff/lib/money";
import { ocToday } from "@/staff/lib/ocDate";
import { addDays, dayLabel, daySpanLabel } from "@rapidual/shared";
import { PAST_WEEK_COUNT, weekEndOn, weekStartOn } from "@/staff/lib/earningsWeek";
import { themed, useColors } from "@/theme/tokens";
import { MyEarnings } from "@/staff/components/earnings/MyEarnings";
import { refreshPayOn, usePayOn } from "@/staff/data/driverPay";

type Period = "today" | "week" | "past";

/** Route pay once it's on for this driver. Tips only until then. */
export default function EarningsScreen() {
  const styles = useStyles();
  const on = usePayOn((s) => s.on);
  useEffect(() => { void refreshPayOn(); }, []);
  return on ? <SafeAreaView testID="earnings-screen" style={styles.screen} edges={["top"]}><MyEarnings /></SafeAreaView> : <TipsScreen />;
}

function TipsScreen() {
  const styles = useStyles();
  const [period, setPeriod] = useState<Period>("today");
  const today = ocToday();
  const thisStart = weekStartOn(today);
  const range = useMemo(() => {
    if (period === "today") return { from: today, to: today };
    if (period === "week") return { from: thisStart, to: weekEndOn(thisStart) };
    return { from: addDays(thisStart, -7 * PAST_WEEK_COUNT), to: addDays(thisStart, -1) };
  }, [period, today, thisStart]);
  const state = useEarningsReport(range.from, range.to);

  return (
    <SafeAreaView testID="earnings-screen" style={styles.screen} edges={["top"]}>
      <EarningsHeader />
      {state.offline && state.report ? <OfflineBanner fetchedAt={state.fetchedAt} /> : null}
      <PeriodControl value={period} onChange={setPeriod} />
      {state.skeleton && !state.report ? (
        <View style={styles.pad}><EarningsSkeleton /></View>
      ) : state.phase === "error" && !state.report ? (
        <View style={styles.pad}><ErrorCard offline={state.offline} onRetry={() => void state.reload()} /></View>
      ) : state.report ? (
        <PeriodList period={period} today={today} days={state.report.days} refreshing={state.refreshing} onRefresh={() => void state.reload()} />
      ) : (
        <View style={styles.flex} />
      )}
    </SafeAreaView>
  );
}

function PeriodList({
  period,
  today,
  days,
  refreshing,
  onRefresh,
}: {
  period: Period;
  today: string;
  days: EarningDay[];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const colors = useColors();
  const refresh = (<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.ink} />) as ReactElement<RefreshControlProps>;
  if (period === "today") return <TodayList today={today} days={days} refresh={refresh} />;
  if (period === "week") return <WeekList today={today} days={days} refresh={refresh} />;
  return <PastList days={days} refresh={refresh} />;
}

function TodayList({ today, days, refresh }: { today: string; days: EarningDay[]; refresh: ReactElement<RefreshControlProps> }) {
  const styles = useStyles();
  const scrollEnd = useScrollEnd();
  const day = days.find((item) => item.serviceDate === today) ?? days[0];
  const tips = tipsInReport({ attribution: "return", from: today, to: today, days });
  const charged = day?.tipsChargedCents ?? sumCharged({ attribution: "return", from: today, to: today, days });
  const pending = day?.tipsPendingCents ?? sumPending({ attribution: "return", from: today, to: today, days });
  const pendingCount = day?.tipsPendingCount ?? tips.filter((tip) => tip.status === "pending").length;
  const chargedCount = day?.tipsChargedCount ?? tips.filter((tip) => tip.status === "charged").length;
  const stops = day?.stopsCompleted ?? sumStops({ attribution: "return", from: today, to: today, days });
  const empty = tips.length === 0;
  return (
    <FlashList
      testID="tips-list"
      data={tips}
      keyExtractor={(item) => item.orderId}
      renderItem={({ item }) => <TipRow tip={item} />}
      refreshControl={refresh}
      contentContainerStyle={[styles.list, { paddingBottom: scrollEnd }]}
      ListHeaderComponent={
        <View>
          <HeroCard
            testID="tips-today"
            eyebrow="TIPS CHARGED TODAY"
            cents={charged}
            muted={charged === 0}
            subhead={`${chargedCount === 1 ? "1 tip charged" : `${chargedCount} tips charged`} · ${dayLabel(today)}`}
            label={`${heroAccessibilityLabel("Tips charged today", charged, chargedCount)}. ${stopsDone(stops)}`}
          />
          <PendingStrip cents={pending} count={pendingCount} />
          <PayRow />
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>TIPS</Text>
            <Text style={styles.sectionMeta}>{stopsDone(stops)} today</Text>
          </View>
        </View>
      }
      ListEmptyComponent={
        empty ? (
          <EmptyEarnings title="No tips yet" body="Tips from customers show up here after your first route day." />
        ) : null
      }
    />
  );
}

function WeekList({ today, days, refresh }: { today: string; days: EarningDay[]; refresh: ReactElement<RefreshControlProps> }) {
  const colors = useColors();
  const styles = useStyles();
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const start = weekStartOn(today);
  const charged = days.reduce((sum, day) => sum + day.tipsChargedCents, 0);
  const pending = days.reduce((sum, day) => sum + day.tipsPendingCents, 0);
  const pendingCount = days.reduce((sum, day) => sum + day.tipsPendingCount, 0);
  const stops = days.reduce((sum, day) => sum + day.stopsCompleted, 0);
  const ordered = [...days].sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));
  return (
    <FlashList
      testID="route-days-list"
      data={ordered}
      keyExtractor={(item) => item.serviceDate}
      renderItem={({ item }) => (
        <Pressable
          testID={`route-day-${item.serviceDate}`}
          accessibilityRole="button"
          accessibilityLabel={routeDayAccessibilityLabel(item, today)}
          onPress={() => router.push(`/(drive)/earnings/day/${item.serviceDate}`)}
          style={styles.dayRow}
        >
          <View style={styles.flex}>
            <View style={styles.dayTitle}>
              <Text style={styles.rowTitle}>{dayLabel(item.serviceDate)}</Text>
              {item.serviceDate === today ? <Text style={styles.todayTag}>TODAY</Text> : null}
            </View>
            <Text style={styles.rowMeta}>{stopsDone(item.stopsCompleted)}</Text>
            {tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted) ? (
              <Text style={styles.rowMeta} maxFontSizeMultiplier={2}>{tipsPerStopLabel(item.tipsChargedCents, item.stopsCompleted)}</Text>
            ) : null}
          </View>
          <View style={styles.amountCol}>
            <Text style={styles.amount} maxFontSizeMultiplier={2}>{formatUsd(item.tipsChargedCents)}</Text>
            <Text style={styles.rowMeta}>charged</Text>
            {item.tipsPendingCents > 0 ? <Text style={styles.pendingAmt} maxFontSizeMultiplier={2}>+{formatUsd(item.tipsPendingCents)} pending</Text> : null}
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.ink3} importantForAccessibility="no" accessibilityElementsHidden />
        </Pressable>
      )}
      refreshControl={refresh}
      contentContainerStyle={[styles.list, { paddingBottom: scrollEnd }]}
      ListHeaderComponent={
        <View>
          <HeroCard
            testID="tips-week"
            eyebrow="TIPS CHARGED THIS WEEK"
            cents={charged}
            muted={charged === 0}
            subhead={`${daySpanLabel(start, weekEndOn(start))} · ${stopsDone(stops)}`}
            label={`${heroAccessibilityLabel("Tips charged this week", charged, days.reduce((sum, day) => sum + day.tipsChargedCount, 0))}. ${stopsDone(stops)}`}
          />
          <PendingStrip cents={pending} count={pendingCount} />
          <PayRow />
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>ROUTE DAYS</Text>
            <Text style={styles.sectionMeta}>Week starts Monday</Text>
          </View>
        </View>
      }
      ListEmptyComponent={<EmptyEarnings title="No route days yet" body="Completed stops and charged tips show up here after a route day." />}
    />
  );
}

function PastList({ days, refresh }: { days: EarningDay[]; refresh: ReactElement<RefreshControlProps> }) {
  const colors = useColors();
  const styles = useStyles();
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const weeks = new Map<string, EarningDay[]>();
  for (const day of days) {
    const start = weekStartOn(day.serviceDate);
    const list = weeks.get(start) ?? [];
    list.push(day);
    weeks.set(start, list);
  }
  const rows = [...weeks.entries()]
    .map(([start, list]) => ({
      start,
      end: weekEndOn(start),
      charged: list.reduce((sum, day) => sum + day.tipsChargedCents, 0),
      stops: list.reduce((sum, day) => sum + day.stopsCompleted, 0),
    }))
    .sort((a, b) => b.start.localeCompare(a.start));
  return (
    <FlashList
      testID="past-weeks-list"
      data={rows}
      keyExtractor={(item) => item.start}
      renderItem={({ item }) => (
        <Pressable
          testID={`past-week-${item.start}`}
          accessibilityRole="button"
          accessibilityLabel={`${daySpanLabel(item.start, item.end)}, ${stopsDone(item.stops)}, ${formatUsd(item.charged)} charged`}
          onPress={() => router.push(`/(drive)/earnings/week/${item.start}`)}
          style={styles.weekRow}
        >
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>{daySpanLabel(item.start, item.end)}</Text>
            <Text style={styles.rowMeta}>{stopsDone(item.stops)}</Text>
          </View>
          <View style={styles.amountCol}>
            <Text style={styles.amount} maxFontSizeMultiplier={2}>{formatUsd(item.charged)}</Text>
            <Text style={styles.rowMeta}>charged</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.ink3} importantForAccessibility="no" accessibilityElementsHidden />
        </Pressable>
      )}
      refreshControl={refresh}
      contentContainerStyle={[styles.list, { paddingBottom: scrollEnd }]}
      ListHeaderComponent={
        <Text style={styles.pastIntro}>Each week shows charged tips and completed stops. Tap a week for its route days.</Text>
      }
      ListEmptyComponent={<EmptyEarnings testID="earnings-empty-past" title="No past weeks yet" body="Older weeks show up here after you finish a route." />}
    />
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  pad: { flex: 1, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20 },
  section: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4, marginTop: 4 },
  sectionLabel: { color: colors.ink3, ...typeScale.caption, fontWeight: "700", letterSpacing: 0.6 },
  sectionMeta: { color: colors.ink3, ...typeScale.caption },
  dayRow: { minHeight: 72, flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  dayTitle: { flexDirection: "row", alignItems: "center", gap: 8 },
  todayTag: { color: colors.pending, ...typeScale.caption, fontWeight: "700" },
  weekRow: { minHeight: 76, flexDirection: "row", alignItems: "center", backgroundColor: colors.surface, borderRadius: radius.card, paddingHorizontal: 14, marginBottom: 8 },
  rowTitle: { color: colors.ink, ...typeScale.headline, fontWeight: "600" },
  rowMeta: { color: colors.ink2, ...typeScale.footnote, marginTop: 2 },
  amountCol: { alignItems: "flex-end", marginRight: 6 },
  amount: { color: colors.ink, ...typeScale.headline, fontWeight: "600", fontVariant: ["tabular-nums"] },
  pendingAmt: { color: colors.pending, ...typeScale.footnote, fontWeight: "600", marginTop: 2 },
  pastIntro: { color: colors.ink2, ...typeScale.subhead, marginBottom: 16 },
}));
