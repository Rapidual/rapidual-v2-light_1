import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { shortDayLabel } from "@rapidual/shared";
import { Card, Screen, Text, useTheme } from "@rapidual/ui";
import { DailyNumbers } from "@/admin/DailyNumbers";
import { SameDayNumbers } from "@/admin/sameday/SameDayNumbers";
import { useConsole } from "@/admin/useConsole";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchMetrics, seconds, share, type Metrics } from "@/lib/adminNumbers";
import { formatUsd } from "@/staff/lib/money";

const RANGES = [7, 30, 90] as const;
const count = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-US"));
const usd = (n: number | null) => (n === null ? "–" : formatUsd(n));
function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View className="py-3 border-t border-line" accessible accessibilityLabel={`${label}, ${value === "–" ? "no data yet" : value}${note ? `. ${note}` : ""}`}>
      <View className="flex-row flex-wrap justify-between items-baseline" style={{ columnGap: 12 }}>
        <Text variant="body" style={{ flexShrink: 1 }}>{label}</Text>
        <Text variant="title2" style={{ fontVariant: ["tabular-nums"] }}>{value}</Text>
      </View>
      {note ? <Text variant="footnote" className="mt-0.5">{note}</Text> : null}
    </View>
  );
}
const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <Card className="mb-4"><Text variant="headline" className="pb-3" accessibilityRole="header">{title}</Text>{children}</Card>;

/** Admin: how the business is doing, worked out from real orders each time. docs/metrics.md says exactly how. */
export default function Numbers() {
  const goBack = useGoBack("/(admin)/admin-account");
  const { colors } = useTheme();
  const on = useConsole();
  const [days, setDays] = useState<number>(30);
  const [m, setM] = useState<Metrics | null | undefined>(undefined);
  const load = useCallback(async (range: number) => { setM(undefined); setM(await fetchMetrics(range)); }, []);
  useEffect(() => { void load(days); }, [days, load]);
  const n = (k: string) => m?.all(k) ?? null;
  const od = (k: string) => m?.onDemand(k) ?? null;

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-3">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>Numbers</Text>
      </View>
      {on ? <DailyNumbers /> : null}
      <View className="flex-row flex-wrap mb-4" style={{ gap: 8 }} accessibilityRole="radiogroup">
        {RANGES.map((r) => (
          <Pressable key={r} testID={`range-${r}`} onPress={() => setDays(r)} accessibilityRole="radio" accessibilityState={{ checked: days === r }} style={{ minHeight: 44, flexGrow: 1 }} className={`rounded-2xl px-4 items-center justify-center border ${days === r ? "bg-primary border-primary" : "bg-surface-2 border-line"}`}>
            <Text variant="headline" style={{ color: days === r ? colors.onPrimary : colors.ink2 }}>{r} days</Text>
          </Pressable>
        ))}
      </View>
      {!m ? <LoadState status={m === null ? "error" : "loading"} what="the numbers" testID="numbers" onRetry={() => void load(days)} /> : (
        <View testID="numbers-ready">
          <Text variant="footnote" className="mb-3">{shortDayLabel(m.from)} to today</Text>
          <Group title="Money">
            <Stat label="Charged" value={usd(n("charged_cents"))} note="Counted orders that are fully paid" />
            <Stat label="Refunded" value={usd(n("refunded_cents"))} note="Sent back for any reason. Not taken off Charged." />
            <Stat label="Tips" value={usd(n("tips_cents"))} note="All of it belongs to drivers" />
            <Stat label="Owed to drivers now" value={usd(n("driver_owed_cents"))} note="Trips, tips, and cancel fees not paid out yet, however old" />
            <Stat label="Owed to us now" value={usd(n("owed_cents"))} note="Counted and not paid yet, however old" />
          </Group>
          <Group title="Laundry">
            <Stat label="Pickups" value={count(n("pickups"))} />
            <Stat label="Bags" value={count(n("bags"))} note={`Counted at WashHQ, in ${count(n("orders_counted"))} orders`} />
            <Stat label="Back on the promised day" value={share(n("returns_kept"), n("returns"))} note={`${count(n("returns_kept"))} of ${count(n("returns"))} returns`} />
            <Stat label="Bag count changed" value={share(n("counts_changed"), n("orders_counted"))} note={`WashHQ counted a different number in ${count(n("counts_changed"))} orders`} />
          </Group>
          <Group title="Customers">
            <Stat label="Ordered" value={count(n("customers"))} />
            <Stat label="New" value={count(n("new_customers"))} note="Their first order ever" />
            <Stat label="Came back" value={count(n("repeat_customers"))} note="Have ordered more than once" />
            <Stat label="Average rating" value={n("rating") === null ? "–" : `${n("rating")!.toFixed(1)} of 5`} note={`From ${count(n("ratings"))} ratings`} />
          </Group>
          <SameDayNumbers days={days} />
          {od("requests") ? (
            <Group title="Pick up now">
              <Stat label="Requests" value={count(od("requests"))} note="After the card was held" />
              <Stat label="Got a driver" value={share(od("matched"), od("requests"))} note={`${count(od("matched"))} of ${count(od("requests"))}. ${count(od("nobody"))} heard "nobody nearby" at least once.`} />
              <Stat label="Time to a driver" value={seconds(od("match_seconds"))} note={`Half were faster. The slowest 1 in 10 took ${seconds(od("match_seconds_slow"))} or more.`} />
              <Stat label="Offers accepted" value={share(od("offers_accepted"), od("offers"))} note={`${count(od("on_route"))} trips joined a route already under way`} />
              <Stat label="Canceled" value={count(od("canceled"))} />
              <Stat label="Driver pay" value={usd(od("driver_pay_cents"))} note="For trips drivers took, before tips" />
            </Group>
          ) : null}
        </View>
      )}
    </Screen>
  );
}
