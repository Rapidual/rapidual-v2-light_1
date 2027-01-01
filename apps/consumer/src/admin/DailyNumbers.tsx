import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { dayLabel, pacificDate } from "@rapidual/shared";
import { Card, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { formatUsd } from "@/staff/lib/money";
import { fetchDays, stopsPerHour, type Day } from "@/admin/data";
import { DASH, Figure, Figures, Segments } from "@/admin/parts";

export const DAYS = 14;
type Measure = "stops" | "charged" | "booked" | "ontime";
const stopsOf = (d: Day) => d.pickups + d.returns + d.storeDrops;
const percent = (d: Day) => (d.timed > 0 ? Math.round((d.onTime / d.timed) * 100) : null);
const MEASURES: readonly { id: Measure; label: string; read: (d: Day) => number | null; show: (n: number) => string }[] = [
  { id: "stops", label: "Stops", read: stopsOf, show: String },
  { id: "charged", label: "Charged", read: (d) => d.chargedCents, show: formatUsd },
  { id: "booked", label: "Booked", read: (d) => d.booked, show: String },
  { id: "ontime", label: "On time", read: percent, show: (n) => `${n}%` },
];

/** Today, then each of the last two weeks, from real orders and stops. docs/metrics.md says how. */
export function DailyNumbers() {
  const { colors } = useTheme();
  const large = useLargeText();
  const [days, setDays] = useState<Day[] | null | undefined>(undefined);
  const [measure, setMeasure] = useState<Measure>("stops");
  const load = useCallback(async () => { setDays(undefined); setDays(await fetchDays(DAYS)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!days) return <View className="mb-4"><LoadState status={days === null ? "error" : "loading"} what="each day" testID="daily" onRetry={() => void load()} /></View>;
  const today = days.find((d) => d.day === pacificDate());
  const m = MEASURES.find((x) => x.id === measure)!;
  // A percent's bar is out of 100. Anything else is out of the best day.
  const top = measure === "ontime" ? 100 : Math.max(1, ...days.map((d) => m.read(d) ?? 0));
  const rate = today ? stopsPerHour({ done: stopsOf(today), minutes: today.shiftMinutes }) : null;
  return (
    <View testID="daily">
      {today ? (
        <Card className="mb-4" testID="daily-today">
          <Text variant="headline" className="mb-3" accessibilityRole="header">Today so far</Text>
          <Figures>
            <Figure label="Booked" value={String(today.booked)} note={today.newCustomers > 0 ? `${today.newCustomers} new` : undefined} />
            <Figure label="Stops done" value={String(stopsOf(today))} />
            <Figure label="Stops an hour" value={rate === null ? DASH : rate.toFixed(1)} />
            <Figure label="On time" value={percent(today) === null ? DASH : `${percent(today)}%`} />
            <Figure label="Charged" value={formatUsd(today.chargedCents)} />
            <Figure label="Reported" value={String(today.reports)} />
          </Figures>
        </Card>
      ) : null}
      <Card className="mb-6">
        <Text variant="headline" className="mb-3" accessibilityRole="header">Each day</Text>
        <Segments label="What to show" options={MEASURES} value={measure} onChange={setMeasure} />
        {days.map((d) => {
          const n = m.read(d);
          const value = n === null ? DASH : m.show(n);
          return (
            <View key={d.day} accessible accessibilityLabel={`${dayLabel(d.day)}, ${m.label} ${n === null ? "nothing to measure" : value}`} testID={`daily-${d.day}`} className={`${large ? "" : "flex-row items-center "}py-1.5`} style={{ gap: large ? 4 : 10 }}>
              <Text variant="footnote" style={large ? undefined : { width: 84 }}>{dayLabel(d.day)}</Text>
              <View className={large ? "" : "flex-1"} style={{ height: 14, borderRadius: 4, overflow: "hidden" }}>
                {n ? <View style={{ width: `${(n / top) * 100}%`, minWidth: 3, height: 14, borderRadius: 4, backgroundColor: colors.primary }} /> : null}
              </View>
              <Text variant="subhead" className="text-ink" style={{ minWidth: large ? undefined : 64, textAlign: large ? "left" : "right", fontVariant: ["tabular-nums"] }}>{value}</Text>
            </View>
          );
        })}
        <Text variant="footnote" className="mt-3">{NOTES[measure]}</Text>
      </Card>
    </View>
  );
}
const NOTES: Record<Measure, string> = {
  stops: "Pickups, returns, and store drops finished that day.",
  charged: "Paid orders counted that day. Refunds aren't taken off.",
  booked: "Orders placed that day.",
  ontime: "Pickups inside their window, and returns on the day they were due. A day with neither has no percent.",
};
