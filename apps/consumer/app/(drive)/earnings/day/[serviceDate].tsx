import { RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams } from "expo-router";
import { typeScale, Text, useScrollEnd } from "@rapidual/ui";
import { useEarningsReport } from "@/staff/data/useEarningsReport";
import { EarningsHeader, EarningsSkeleton, EmptyEarnings, ErrorCard, HeroCard, OfflineBanner, PendingStrip, StopRow, TipRow } from "@/staff/components/earnings/Chrome";
import { heroAccessibilityLabel, tipsInReport, stopsDone } from "@/staff/lib/earnings";
import { dayLabel } from "@rapidual/shared";
import { ocToday } from "@/staff/lib/ocDate";
import { themed, useColors } from "@/theme/tokens";
import { useGoBack } from "@/hooks/useGoBack";

export default function RouteDayDetail() {
  const colors = useColors();
  const styles = useStyles();
  const goBack = useGoBack("/(drive)/earnings");
  const scrollEnd = useScrollEnd();
  const { serviceDate = "" } = useLocalSearchParams<{ serviceDate: string }>();
  const state = useEarningsReport(serviceDate, serviceDate);
  const day = state.report?.days.find((item) => item.serviceDate === serviceDate) ?? state.report?.days[0];
  const tips = state.report ? tipsInReport(state.report).filter((tip) => tip.note) : [];
  const stops = day?.stops ?? [];
  const charged = day?.tipsChargedCents ?? 0;
  const today = ocToday();
  const subtitle = serviceDate === today ? "Route day · today" : "Route day";

  return (
    <SafeAreaView testID="earnings-day-detail" style={styles.screen} edges={["top"]}>
      <EarningsHeader title={serviceDate ? dayLabel(serviceDate) : "Route day"} onBack={goBack} />
      {state.offline && state.report ? <OfflineBanner fetchedAt={state.fetchedAt} /> : null}
      {state.skeleton && !state.report ? (
        <View style={styles.pad}><EarningsSkeleton /></View>
      ) : state.phase === "error" && !state.report ? (
        <View style={styles.pad}><ErrorCard offline={state.offline} onRetry={() => void state.reload()} /></View>
      ) : (
        <FlashList
          testID="route-stops"
          data={stops}
          keyExtractor={(item) => item.stopId}
          renderItem={({ item }) => <StopRow stop={item} />}
          refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void state.reload()} tintColor={colors.ink} />}
          contentContainerStyle={[styles.list, { paddingBottom: scrollEnd }]}
          ListHeaderComponent={
            <View>
              <Text style={styles.kicker}>{subtitle}</Text>
              <HeroCard
                testID="tips-route-day"
                eyebrow="TIPS CHARGED THIS ROUTE DAY"
                cents={charged}
                muted={charged === 0}
                subhead={`${stopsDone(day?.stopsCompleted ?? 0)} · ${serviceDate ? dayLabel(serviceDate) : ""}`}
                label={heroAccessibilityLabel("Tips charged this route day", charged, day?.tipsChargedCount ?? 0)}
              />
              <PendingStrip cents={day?.tipsPendingCents ?? 0} count={day?.tipsPendingCount ?? 0} />
              {tips.length > 0 ? (
                <View testID="late-tips">
                  <Text style={styles.section}>TIPS</Text>
                  {tips.map((tip) => <TipRow key={tip.orderId} tip={tip} />)}
                </View>
              ) : null}
              <View style={styles.sectionRow}>
                <Text style={styles.section}>STOPS</Text>
                <Text style={styles.sectionMeta}>Stop order on your route</Text>
              </View>
            </View>
          }
          ListEmptyComponent={<EmptyEarnings title="No stops" body="Nothing was assigned on this route day." />}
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
  section: { color: colors.ink3, ...typeScale.caption, fontWeight: "700", letterSpacing: 0.6, marginBottom: 8, marginTop: 8 },
  sectionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  sectionMeta: { color: colors.ink3, ...typeScale.caption },
}));
