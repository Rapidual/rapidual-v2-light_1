import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { radius, typeScale, Text } from "@rapidual/ui";
import { useShift } from "@/staff/store/shift";
import { formatUsd } from "@/staff/lib/money";
import { clockLabel } from "@rapidual/shared";
import {
  FAILED_TIP_DETAIL,
  pendingAccessibilityLabel,
  stopAccessibilityLabel,
  stopKindTitle,
  tipAccessibilityLabel,
  tipsPerStopCents,
  type EarningStop,
  type EarningTip,
} from "@/staff/lib/earnings";
import { themed, useColors } from "@/theme/tokens";

const tabular = { fontVariant: ["tabular-nums"] as ["tabular-nums"] };

export function EarningsHeader({ title = "Earnings", onBack }: { title?: string; onBack?: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const status = useShift((s) => s.status);
  const online = status === "unknown" ? null : status === "online";

  return (
    <View style={styles.header}>
      <View style={styles.headerSide}>
        {onBack ? (
          <Pressable testID="earnings-back" onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
        ) : null}
        <Text variant="title" accessibilityRole="header" style={[styles.title, { flexShrink: 1 }]}>{title}</Text>
      </View>
      {onBack ? null : online == null ? <View style={styles.pill} /> : (
        <View testID="earnings-online" accessibilityLabel={online ? "Online" : "Offline"} style={styles.pill}>
          <View style={[styles.dot, { backgroundColor: online ? colors.success : colors.ink3 }]} />
          <Text variant="footnote" style={styles.pillText}>{online ? "ONLINE" : "OFFLINE"}</Text>
        </View>
      )}
    </View>
  );
}

export function PeriodControl({ value, onChange }: { value: "today" | "week" | "past"; onChange: (next: "today" | "week" | "past") => void }) {
  const styles = useStyles();
  const items = [
    { id: "today" as const, label: "Today" },
    { id: "week" as const, label: "This week" },
    { id: "past" as const, label: "Past weeks" },
  ];
  return (
    <View style={styles.period}>
      {items.map((item) => {
        const selected = value === item.id;
        return (
          <Pressable
            key={item.id}
            testID={`earnings-period-${item.id}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}
            onPress={() => onChange(item.id)}
            style={[styles.segment, selected && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function HeroCard({
  testID,
  eyebrow,
  cents,
  subhead,
  muted,
  label,
}: {
  testID: string;
  eyebrow: string;
  cents: number;
  subhead: string;
  muted?: boolean;
  label: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View testID={testID} accessible accessibilityLabel={label} style={styles.card}>
      <Text variant="eyebrow" style={styles.eyebrow}>{eyebrow}</Text>
      <Text testID={`${testID}-amount`} style={[styles.hero, muted && { color: colors.ink2 }]} maxFontSizeMultiplier={2}>
        {formatUsd(cents)}
      </Text>
      <Text style={styles.subhead}>{subhead}</Text>
    </View>
  );
}

export function PendingStrip({ cents, count }: { cents: number; count: number }) {
  const colors = useColors();
  const styles = useStyles();
  if (cents <= 0 || count <= 0) return null;
  return (
    <View testID="tips-pending" accessible accessibilityLabel={pendingAccessibilityLabel(cents, count)} style={styles.pending}>
      <Ionicons name="time-outline" size={18} color={colors.pending} importantForAccessibility="no" accessibilityElementsHidden />
      <View style={styles.pendingCopy}>
        <Text style={styles.pendingTitle} maxFontSizeMultiplier={2}>{formatUsd(cents)} pending · {count === 1 ? "1 tip" : `${count} tips`}</Text>
        <Text style={styles.pendingBody}>Not charged yet. Counts once the customer's tip payment goes through.</Text>
      </View>
    </View>
  );
}

/** The way to trips, payouts, and the bank. This screen is tips only. */
export function PayRow() {
  const colors = useColors();
  const styles = useStyles();
  const router = useRouter();
  return (
    <Pressable testID="open-pay" onPress={() => router.push("/(drive)/earnings/pay")} accessibilityRole="button" accessibilityLabel="Pay. Trips, tips, and your payouts" style={styles.base}>
      <View style={styles.infoTile}>
        <Ionicons name="wallet" size={22} color={colors.primary} importantForAccessibility="no" accessibilityElementsHidden />
      </View>
      <View style={styles.baseCopy}>
        <Text style={styles.baseTitle}>Pay</Text>
        <Text style={styles.baseSub}>Trips, tips, and your payouts</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.ink3} importantForAccessibility="no" accessibilityElementsHidden />
    </Pressable>
  );
}

export function OfflineBanner({ fetchedAt }: { fetchedAt: string | null }) {
  const colors = useColors();
  const styles = useStyles();
  const time = fetchedAt ? clockLabel(fetchedAt) : "";
  return (
    <View testID="earnings-offline" accessibilityRole="alert" accessibilityLabel={`You're offline. Showing saved earnings, last updated ${time}.`} style={styles.offline}>
      <Ionicons name="cloud-offline-outline" size={18} color={colors.pending} importantForAccessibility="no" accessibilityElementsHidden />
      <View style={styles.pendingCopy}>
        <Text style={styles.pendingTitle}>You're offline</Text>
        <Text style={styles.pendingBody}>Saved earnings · Last updated {time}</Text>
      </View>
    </View>
  );
}

export function EmptyEarnings({ title, body, testID = "earnings-empty" }: { title: string; body: string; testID?: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View testID={testID} accessibilityLabel={`${title}. ${body}`} style={styles.empty}>
      <Ionicons name="cash-outline" size={28} color={colors.primary} importantForAccessibility="no" accessibilityElementsHidden />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
    </View>
  );
}

export function ErrorCard({ offline, onRetry }: { offline: boolean; onRetry: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const body = offline
    ? "You're offline and there are no saved earnings yet."
    : "Check your connection and try again. Nothing is lost; tips are recorded on the order.";
  return (
    <View>
      <View testID="earnings-error" accessibilityLabel={`Couldn't load your earnings. ${body}`} style={styles.errorCard}>
        <Ionicons name="alert-circle-outline" size={28} color={colors.ink2} importantForAccessibility="no" accessibilityElementsHidden />
        <Text style={styles.errorTitle}>Couldn't load your earnings</Text>
        <Text style={styles.errorBody}>{body}</Text>
        <Pressable testID="earnings-retry" accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} style={styles.retry}>
          <Ionicons name="refresh" size={16} color={colors.onPrimary} importantForAccessibility="no" accessibilityElementsHidden />
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </View>
      <PayRow />
    </View>
  );
}

export function EarningsSkeleton() {
  const styles = useStyles();
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => setReduce(true));
  }, []);
  return (
    <View testID="earnings-loading" accessibilityLabel="Loading earnings" accessibilityRole="progressbar">
      <View style={[styles.block, styles.blockHero, !reduce && styles.pulse]} />
      <View style={[styles.block, styles.blockBase, !reduce && styles.pulse]} />
      <View style={[styles.block, styles.blockList, !reduce && styles.pulse]} />
    </View>
  );
}

export function TipRow({ tip }: { tip: EarningTip }) {
  const colors = useColors();
  const styles = useStyles();
  const failed = tip.status === "not_charged";
  const pending = tip.status === "pending";
  const time = tip.chargedAt ? clockLabel(tip.chargedAt) : "";
  const title = tip.city ? `Tip · ${tip.city}` : "Tip";
  return (
    <View testID={`tip-row-${tip.orderId}`} accessible accessibilityLabel={tipAccessibilityLabel(tip)} style={styles.row}>
      <View style={styles.coin}>
        <Ionicons name="cash-outline" size={18} color={colors.primary} importantForAccessibility="no" accessibilityElementsHidden />
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        {failed ? (
          <Text testID={`tip-row-${tip.orderId}-detail`} style={styles.failedDetail}>{tip.detail ?? FAILED_TIP_DETAIL}</Text>
        ) : time ? <Text style={styles.rowMeta}>{time}</Text> : null}
        {tip.note ? <Text testID={`tip-row-${tip.orderId}-note`} style={styles.rowMeta}>{tip.note}</Text> : null}
      </View>
      {failed ? (
        <Text testID={`tip-row-${tip.orderId}-status`} style={styles.notCharged}>Not charged</Text>
      ) : (
        <View style={styles.amountCol}>
          <Text testID={`tip-row-${tip.orderId}-status`} style={[styles.amount, pending && { color: colors.pending }]} maxFontSizeMultiplier={2}>
            {formatUsd(pending ? tip.pendingCents : tip.chargedCents)}
          </Text>
          <View style={[styles.chip, pending ? styles.chipPending : styles.chipCharged]}>
            <Ionicons name={pending ? "time-outline" : "checkmark"} size={12} color={pending ? colors.pending : colors.primary} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={[styles.chipText, pending && { color: colors.pending }]}>{pending ? "PENDING" : "CHARGED"}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

export function StopRow({ stop }: { stop: EarningStop }) {
  const colors = useColors();
  const styles = useStyles();
  const failed = stop.tipStatus === "not_charged";
  const pending = stop.tipStatus === "pending";
  const none = stop.tipStatus === "none" || (!failed && !pending && stop.amountCents === 0);
  return (
    <View testID={`stop-row-${stop.stopId}`} accessible accessibilityLabel={stopAccessibilityLabel(stop)} style={styles.row}>
      <View style={styles.seq}><Text style={styles.seqText}>{stop.seq}</Text></View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{stopKindTitle(stop.kind)}</Text>
        {stop.place ? <Text style={styles.rowMeta}>{stop.place}</Text> : null}
        {failed ? <Text testID={`stop-row-${stop.stopId}-detail`} style={styles.failedDetail}>{stop.detail ?? FAILED_TIP_DETAIL}</Text> : null}
      </View>
      {failed ? (
        <Text testID={`stop-row-${stop.stopId}-status`} style={styles.notCharged}>Not charged</Text>
      ) : none ? (
        <Text style={styles.noTip}>No tip</Text>
      ) : (
        <Text testID={`stop-row-${stop.stopId}-status`} style={[styles.amount, pending && { color: colors.pending }]} maxFontSizeMultiplier={2}>
          {formatUsd(stop.amountCents)}
        </Text>
      )}
    </View>
  );
}

export function tipsPerStopLabel(chargedCents: number, stops: number): string | null {
  const per = tipsPerStopCents(chargedCents, stops);
  if (per == null) return null;
  return `${formatUsd(per)} in tips per stop`;
}

const useStyles = themed((colors) => StyleSheet.create({
  header: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  headerSide: { flexDirection: "row", alignItems: "center", flexGrow: 1, flexShrink: 1 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: 4 },
  title: { color: colors.ink, ...typeScale.title1, fontWeight: "700" },
  pill: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  pillText: { color: colors.ink, ...typeScale.footnote, fontWeight: "700", letterSpacing: 0.4 },
  period: { flexDirection: "row", flexWrap: "wrap", backgroundColor: colors.surface, borderRadius: radius.card, padding: 4, marginHorizontal: 20, marginBottom: 12, minHeight: 56 },
  segment: { flexGrow: 1, minHeight: 48, borderRadius: radius.chip, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  segmentOn: { backgroundColor: colors.primary },
  segmentText: { color: colors.ink2, ...typeScale.subhead, fontWeight: "600" },
  segmentTextOn: { color: colors.onPrimary },
  card: { backgroundColor: colors.surface, borderRadius: radius.hero, padding: 18, marginBottom: 12 },
  eyebrow: { color: colors.ink3, ...typeScale.caption, fontWeight: "700", letterSpacing: 0.6 },
  hero: { color: colors.ink, ...typeScale.metric, fontWeight: "700", marginTop: 4, ...tabular },
  subhead: { color: colors.ink2, ...typeScale.subhead, marginTop: 4 },
  pending: { flexDirection: "row", borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.pending, backgroundColor: "rgba(255,198,30,0.08)", borderRadius: radius.card, padding: 14, marginBottom: 12 },
  pendingCopy: { flex: 1, marginLeft: 10 },
  pendingTitle: { color: colors.pending, ...typeScale.headline, fontWeight: "700" },
  pendingBody: { color: colors.ink2, ...typeScale.footnote, marginTop: 2 },
  base: { flexDirection: "row", alignItems: "center", backgroundColor: colors.surface, borderRadius: radius.card, padding: 14, minHeight: 76, marginBottom: 12 },
  infoTile: { width: 40, height: 40, borderRadius: radius.chip, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" },
  baseCopy: { flex: 1, marginLeft: 12 },
  baseTitle: { color: colors.ink, ...typeScale.headline, fontWeight: "600" },
  baseSub: { color: colors.ink2, ...typeScale.footnote, marginTop: 2 },
  offline: { flexDirection: "row", borderWidth: 1.5, borderColor: colors.pending, borderRadius: radius.card, padding: 12, marginHorizontal: 20, marginBottom: 12 },
  empty: { backgroundColor: colors.surface, borderRadius: radius.card, padding: 24, alignItems: "center" },
  emptyTitle: { color: colors.ink, ...typeScale.headline, fontWeight: "700", marginTop: 8 },
  emptyBody: { color: colors.ink2, ...typeScale.subhead, textAlign: "center", marginTop: 6 },
  errorCard: { backgroundColor: colors.surface, borderRadius: radius.card, padding: 20, alignItems: "center", marginBottom: 12 },
  errorTitle: { color: colors.ink, ...typeScale.title2, fontWeight: "700", textAlign: "center", marginTop: 8 },
  errorBody: { color: colors.ink2, ...typeScale.subhead, textAlign: "center", marginTop: 6 },
  retry: { marginTop: 16, minHeight: 56, borderRadius: radius.card, backgroundColor: colors.primary, alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  retryText: { color: colors.onPrimary, ...typeScale.headline, fontWeight: "700" },
  block: { backgroundColor: colors.surface, borderRadius: radius.card, marginBottom: 12 },
  blockHero: { height: 120 },
  blockBase: { height: 76 },
  blockList: { height: 180 },
  pulse: { opacity: 0.72 },
  row: { minHeight: 72, flexDirection: "row", alignItems: "center", paddingVertical: 10 },
  coin: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" },
  seq: { width: 36, height: 36, borderRadius: radius.chip, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" },
  seqText: { color: colors.primary, fontWeight: "700" },
  rowCopy: { flex: 1, marginLeft: 12 },
  rowTitle: { color: colors.ink, ...typeScale.headline, fontWeight: "600" },
  rowMeta: { color: colors.ink2, ...typeScale.footnote, marginTop: 2 },
  failedDetail: { color: colors.ink3, ...typeScale.footnote, marginTop: 2 },
  notCharged: { color: colors.ink3, ...typeScale.subhead, fontWeight: "600" },
  noTip: { color: colors.ink3, ...typeScale.subhead },
  amountCol: { alignItems: "flex-end" },
  amount: { color: colors.ink, ...typeScale.headline, fontWeight: "600", ...tabular },
  chip: { flexDirection: "row", alignItems: "center", marginTop: 4, borderRadius: radius.chip, paddingHorizontal: 6, paddingVertical: 2, gap: 3 },
  chipCharged: { backgroundColor: colors.surface2 },
  chipPending: { borderWidth: 1, borderStyle: "dashed", borderColor: colors.pending },
  chipText: { color: colors.primary, ...typeScale.caption, fontWeight: "700" },
}));
