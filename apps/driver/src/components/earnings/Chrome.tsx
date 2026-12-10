import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { Text } from "@rapidual/ui";
import { LOCATION_TASK } from "@/lib/location";
import { formatUsd } from "@/lib/money";
import { ocTimeLabel } from "@/lib/ocDate";
import {
  FAILED_TIP_DETAIL,
  pendingAccessibilityLabel,
  stopAccessibilityLabel,
  stopKindTitle,
  tipAccessibilityLabel,
  tipsPerStopCents,
  type EarningStop,
  type EarningTip,
} from "@/lib/earnings";
import { earn } from "@/theme/earnings";

const tabular = { fontVariant: ["tabular-nums"] as ["tabular-nums"] };

export function EarningsHeader({ title = "Earnings", onBack }: { title?: string; onBack?: () => void }) {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    void Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)
      .then((sharing) => {
        if (active) setOnline(sharing);
      })
      .catch(() => {
        if (active) setOnline(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <View style={styles.header}>
      <View style={styles.headerSide}>
        {onBack ? (
          <Pressable testID="earnings-back" onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
            <Ionicons name="chevron-back" size={26} color={earn.ink} />
          </Pressable>
        ) : null}
        <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={1.4}>{title}</Text>
      </View>
      {onBack ? null : online == null ? <View style={styles.pill} /> : (
        <View testID="earnings-online" accessibilityLabel={online ? "Online" : "Offline"} style={styles.pill}>
          <View style={[styles.dot, { backgroundColor: online ? earn.accent : earn.ink3 }]} />
          <Text style={styles.pillText}>{online ? "ONLINE" : "OFFLINE"}</Text>
        </View>
      )}
    </View>
  );
}

export function PeriodControl({ value, onChange }: { value: "today" | "week" | "past"; onChange: (next: "today" | "week" | "past") => void }) {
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
  return (
    <View testID={testID} accessible accessibilityLabel={label} style={styles.card}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text testID={`${testID}-amount`} style={[styles.hero, muted && { color: earn.ink2 }]} maxFontSizeMultiplier={1.4}>
        {formatUsd(cents)}
      </Text>
      <Text style={styles.subhead}>{subhead}</Text>
    </View>
  );
}

export function PendingStrip({ cents, count }: { cents: number; count: number }) {
  if (cents <= 0 || count <= 0) return null;
  return (
    <View testID="tips-pending" accessible accessibilityLabel={pendingAccessibilityLabel(cents, count)} style={styles.pending}>
      <Ionicons name="time-outline" size={18} color={earn.accent} importantForAccessibility="no" accessibilityElementsHidden />
      <View style={styles.pendingCopy}>
        <Text style={styles.pendingTitle}>{formatUsd(cents)} pending · {count === 1 ? "1 tip" : `${count} tips`}</Text>
        <Text style={styles.pendingBody}>Not charged yet. Counts once the customer's tip payment goes through.</Text>
      </View>
    </View>
  );
}

export function BasePayRow() {
  return (
    <View testID="base-pay" accessible accessibilityLabel="Base pay: set by Rapidual. Only tips are shown on this screen." style={styles.base}>
      <View style={styles.infoTile}>
        <Ionicons name="information-circle" size={22} color={earn.primary} importantForAccessibility="no" accessibilityElementsHidden />
      </View>
      <View style={styles.baseCopy}>
        <Text style={styles.baseTitle}>Base pay: set by Rapidual</Text>
        <Text style={styles.baseSub}>Only tips are shown on this screen.</Text>
      </View>
    </View>
  );
}

export function OfflineBanner({ fetchedAt }: { fetchedAt: string | null }) {
  const time = fetchedAt ? ocTimeLabel(fetchedAt) : "";
  return (
    <View testID="earnings-offline" accessibilityRole="alert" accessibilityLabel={`You're offline. Showing saved earnings, last updated ${time}.`} style={styles.offline}>
      <Ionicons name="cloud-offline-outline" size={18} color={earn.accent} importantForAccessibility="no" accessibilityElementsHidden />
      <View style={styles.pendingCopy}>
        <Text style={styles.pendingTitle}>You're offline</Text>
        <Text style={styles.pendingBody}>Saved earnings · Last updated {time}</Text>
      </View>
    </View>
  );
}

export function EmptyEarnings({ title, body, testID = "earnings-empty" }: { title: string; body: string; testID?: string }) {
  return (
    <View testID={testID} accessibilityLabel={`${title}. ${body}`} style={styles.empty}>
      <Ionicons name="cash-outline" size={28} color={earn.primary} importantForAccessibility="no" accessibilityElementsHidden />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
    </View>
  );
}

export function ErrorCard({ offline, onRetry }: { offline: boolean; onRetry: () => void }) {
  const body = offline
    ? "You're offline and there are no saved earnings yet."
    : "Check your connection and try again. Nothing is lost; tips are recorded on the order.";
  return (
    <View>
      <View testID="earnings-error" accessibilityLabel={`Couldn't load your earnings. ${body}`} style={styles.errorCard}>
        <Ionicons name="alert-circle-outline" size={28} color={earn.ink2} importantForAccessibility="no" accessibilityElementsHidden />
        <Text style={styles.errorTitle}>Couldn't load your earnings</Text>
        <Text style={styles.errorBody}>{body}</Text>
        <Pressable testID="earnings-retry" accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} style={styles.retry}>
          <Ionicons name="refresh" size={16} color={earn.onPrimary} importantForAccessibility="no" accessibilityElementsHidden />
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </View>
      <BasePayRow />
    </View>
  );
}

export function EarningsSkeleton() {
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
  const failed = tip.status === "not_charged";
  const pending = tip.status === "pending";
  const time = tip.chargedAt ? ocTimeLabel(tip.chargedAt) : "";
  const title = tip.city ? `Tip · ${tip.city}` : "Tip";
  return (
    <View testID={`tip-row-${tip.orderId}`} accessible accessibilityLabel={tipAccessibilityLabel(tip)} style={styles.row}>
      <View style={styles.coin}>
        <Ionicons name="cash-outline" size={18} color={earn.primary} importantForAccessibility="no" accessibilityElementsHidden />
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
          <Text testID={`tip-row-${tip.orderId}-status`} style={[styles.amount, pending && { color: earn.accent }]} maxFontSizeMultiplier={1.6}>
            {formatUsd(pending ? tip.pendingCents : tip.chargedCents)}
          </Text>
          <View style={[styles.chip, pending ? styles.chipPending : styles.chipCharged]}>
            <Ionicons name={pending ? "time-outline" : "checkmark"} size={12} color={pending ? earn.accent : earn.primary} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={[styles.chipText, pending && { color: earn.accent }]}>{pending ? "PENDING" : "CHARGED"}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

export function StopRow({ stop }: { stop: EarningStop }) {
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
        <Text testID={`stop-row-${stop.stopId}-status`} style={[styles.amount, pending && { color: earn.accent }]} maxFontSizeMultiplier={1.6}>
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

export function EarningsTabBar({ current }: { current: "drive" | "earnings" | "account" }) {
  const router = useRouter();
  const items = [
    { id: "drive" as const, label: "Drive", icon: "navigate-outline" as const, href: "/(app)/manifest" },
    { id: "earnings" as const, label: "Earnings", icon: "wallet-outline" as const, href: "/(app)/earnings" },
    { id: "account" as const, label: "Account", icon: "person-outline" as const, href: "/(app)/account" },
  ];
  return (
    <View style={styles.tabs}>
      {items.map((item) => {
        const selected = current === item.id;
        return (
          <Pressable
            key={item.id}
            testID={`earnings-tab-${item.id}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}
            onPress={() => {
              if (!selected) router.replace(item.href);
            }}
            style={styles.tab}
          >
            <Ionicons name={item.icon} size={22} color={selected ? earn.primary : earn.ink3} importantForAccessibility="no" accessibilityElementsHidden />
            <Text style={[styles.tabText, selected && { color: earn.primary }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  headerSide: { flexDirection: "row", alignItems: "center", flex: 1 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: 4 },
  title: { color: earn.ink, fontSize: 28, fontWeight: "700" },
  pill: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: earn.surface, flexDirection: "row", alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  pillText: { color: earn.ink, fontSize: 13, fontWeight: "700", letterSpacing: 0.4 },
  period: { flexDirection: "row", flexWrap: "wrap", backgroundColor: earn.surface, borderRadius: 16, padding: 4, marginHorizontal: 20, marginBottom: 12, minHeight: 56 },
  segment: { flexGrow: 1, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  segmentOn: { backgroundColor: earn.primary },
  segmentText: { color: earn.ink2, fontSize: 14, fontWeight: "600" },
  segmentTextOn: { color: earn.onPrimary },
  card: { backgroundColor: earn.surface, borderRadius: 24, padding: 18, marginBottom: 12 },
  eyebrow: { color: earn.ink3, fontSize: 12, fontWeight: "700", letterSpacing: 0.6 },
  hero: { color: earn.ink, fontSize: 48, fontWeight: "700", marginTop: 4, ...tabular },
  subhead: { color: earn.ink2, fontSize: 15, marginTop: 4 },
  pending: { flexDirection: "row", borderWidth: 1.5, borderStyle: "dashed", borderColor: earn.accent, backgroundColor: "rgba(255,198,30,0.08)", borderRadius: 18, padding: 14, marginBottom: 12 },
  pendingCopy: { flex: 1, marginLeft: 10 },
  pendingTitle: { color: earn.accent, fontSize: 16, fontWeight: "700" },
  pendingBody: { color: earn.ink2, fontSize: 13, marginTop: 2 },
  base: { flexDirection: "row", alignItems: "center", backgroundColor: earn.surface, borderRadius: 18, padding: 14, minHeight: 76, marginBottom: 12 },
  infoTile: { width: 40, height: 40, borderRadius: 12, backgroundColor: earn.surface2, alignItems: "center", justifyContent: "center" },
  baseCopy: { flex: 1, marginLeft: 12 },
  baseTitle: { color: earn.ink, fontSize: 18, fontWeight: "600" },
  baseSub: { color: earn.ink2, fontSize: 13, marginTop: 2 },
  offline: { flexDirection: "row", borderWidth: 1.5, borderColor: earn.accent, borderRadius: 16, padding: 12, marginHorizontal: 20, marginBottom: 12 },
  empty: { backgroundColor: earn.surface, borderRadius: 18, padding: 24, alignItems: "center" },
  emptyTitle: { color: earn.ink, fontSize: 18, fontWeight: "700", marginTop: 8 },
  emptyBody: { color: earn.ink2, fontSize: 15, textAlign: "center", marginTop: 6 },
  errorCard: { backgroundColor: earn.surface, borderRadius: 18, padding: 20, alignItems: "center", marginBottom: 12 },
  errorTitle: { color: earn.ink, fontSize: 20, fontWeight: "700", textAlign: "center", marginTop: 8 },
  errorBody: { color: earn.ink2, fontSize: 15, textAlign: "center", marginTop: 6 },
  retry: { marginTop: 16, minHeight: 56, borderRadius: 16, backgroundColor: earn.primary, alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  retryText: { color: earn.onPrimary, fontSize: 16, fontWeight: "700" },
  block: { backgroundColor: earn.surface, borderRadius: 18, marginBottom: 12 },
  blockHero: { height: 120 },
  blockBase: { height: 76 },
  blockList: { height: 180 },
  pulse: { opacity: 0.72 },
  row: { minHeight: 72, flexDirection: "row", alignItems: "center", paddingVertical: 10 },
  coin: { width: 40, height: 40, borderRadius: 20, backgroundColor: earn.surface2, alignItems: "center", justifyContent: "center" },
  seq: { width: 36, height: 36, borderRadius: 10, backgroundColor: earn.surface2, alignItems: "center", justifyContent: "center" },
  seqText: { color: earn.primary, fontWeight: "700" },
  rowCopy: { flex: 1, marginLeft: 12 },
  rowTitle: { color: earn.ink, fontSize: 17, fontWeight: "600" },
  rowMeta: { color: earn.ink2, fontSize: 13, marginTop: 2 },
  failedDetail: { color: earn.ink3, fontSize: 13, marginTop: 2 },
  notCharged: { color: earn.ink3, fontSize: 15, fontWeight: "600" },
  noTip: { color: earn.ink3, fontSize: 15 },
  amountCol: { alignItems: "flex-end" },
  amount: { color: earn.ink, fontSize: 19, fontWeight: "600", ...tabular },
  chip: { flexDirection: "row", alignItems: "center", marginTop: 4, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2, gap: 3 },
  chipCharged: { backgroundColor: earn.surface2 },
  chipPending: { borderWidth: 1, borderStyle: "dashed", borderColor: earn.accent },
  chipText: { color: earn.primary, fontSize: 10, fontWeight: "700" },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: earn.line, backgroundColor: earn.bg, paddingTop: 8, paddingBottom: 10 },
  tab: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center" },
  tabText: { color: earn.ink3, fontSize: 12, marginTop: 2 },
});
