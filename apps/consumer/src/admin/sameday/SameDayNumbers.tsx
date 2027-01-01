import { useEffect, useState } from "react";
import { View } from "react-native";
import { addDays, pacificDate } from "@rapidual/shared";
import { Button, Card, Text, useLargeText } from "@rapidual/ui";
import { outcome } from "@/lib/haptics";
import { formatUsd } from "@/staff/lib/money";
import { fetchNumbers, type Numbers } from "./data";
import { exportSameDay, type Kind } from "./export";

const none = "–";
const FILES: readonly (readonly [Kind, string])[] = [["orders", "Orders, CSV"], ["routes", "Routes, CSV"], ["all", "All, JSON"]];
const share = (part: number | null, all: number | null) => (part === null || !all ? none : `${Math.round((part / all) * 100)}%`);

/** Same-Day Stores: does it ride with laundry, does it pay, and is the hold right. Real orders and measured routes only. */
export function SameDayNumbers({ days }: { days: number }) {
  const [n, setN] = useState<Numbers | null | undefined>(undefined);
  const large = useLargeText();
  const [busy, setBusy] = useState<Kind | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => { let here = true; const today = pacificDate(); void fetchNumbers(addDays(today, 1 - days), today).then((found) => { if (here) setN(found); }); return () => { here = false; }; }, [days]);
  const take = async (kind: Kind) => {
    if (busy) return;
    setBusy(kind);
    const today = pacificDate();
    setError(outcome(await exportSameDay(kind, addDays(today, 1 - days), today)));
    setBusy(null);
  };
  // Nothing until there's an order to count.
  if (!n || !n.get("orders")) return null;
  const g = n.get, usd = (k: string) => (g(k) === null ? none : formatUsd(g(k)!)), num = (k: string) => (g(k) === null ? none : g(k)!.toLocaleString("en-US"));
  const v = g("variance_bps"), held = g("held_cents"), charged = g("charged_cents");
  const rows: [string, string, string?][] = [
    ["Orders", num("orders"), `${num("paid")} paid, ${num("canceled")} canceled`],
    ["Laundry orders that added a store", share(g("attached"), g("laundry_orders")), `${num("attached")} of ${num("laundry_orders")}`],
    ["Average order", usd("average_cents")], ["Delivery fees", usd("fees_cents")],
    ["Receipt against the estimate", v === null ? none : `${v > 0 ? "+" : ""}${(v / 100).toFixed(1)}%`, held && charged !== null ? `Charged ${share(charged, held)} of what we held` : undefined],
    ["Time to buy it", g("minutes_to_place") === null ? none : `${num("minutes_to_place")} min`, "Half were faster"],
    ["Items that were out", share(g("items_out"), g("items"))], ["Swaps they said yes to", share(g("swaps_yes"), g("swaps_asked")), `${num("swaps_yes")} of ${num("swaps_asked")}`],
    ["Stops a mile", g("stops_per_mile") === null ? none : String(g("stops_per_mile")), "Every stop on routes Mapbox measured"], ["Miles saved by combining", num("miles_saved"), `Over ${num("route_days")} measured routes`],
  ];
  return (
    <Card className="mb-4" testID="same-day-numbers">
      <Text variant="headline" className="pb-3" accessibilityRole="header">Same-Day Stores</Text>
      {n.realMoney ? null : <Text variant="footnote" className="pb-3">These are test orders. No real money moved.</Text>}
      {rows.map(([label, value, note]) => (
        <View key={label} className="py-3 border-t border-line" accessible accessibilityLabel={`${label}, ${value === none ? "no data yet" : value}${note ? `. ${note}` : ""}`}>
          <View className="flex-row flex-wrap justify-between items-baseline" style={{ columnGap: 12 }}><Text variant="body" style={{ flexShrink: 1 }}>{label}</Text><Text variant="title2" style={{ fontVariant: ["tabular-nums"] }}>{value}</Text></View>
          {note ? <Text variant="footnote" className="mt-0.5">{note}</Text> : null}
        </View>
      ))}
      <View className="pt-4 border-t border-line">
        <Text variant="body">Take it with you</Text>
        <Text variant="footnote" className="mt-0.5">{`Finished ${n.realMoney ? "" : "test "}orders and measured routes only. No names or addresses.`}</Text>
        <View className={large ? "mt-3" : "flex-row flex-wrap mt-3"} style={{ gap: 8 }}>
          {FILES.map(([kind, title]) => <Button key={kind} title={title} size="md" variant="secondary" loading={busy === kind} onPress={() => void take(kind)} testID={`export-${kind}`} />)}
        </View>
        {error ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert" testID="export-error">{error}</Text> : null}
      </View>
    </Card>
  );
}
