import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { addDays, dayLabel, daySpanLabel, momentLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Screen, Text } from "@rapidual/ui";
import { DASH, Figure, Figures } from "@/admin/parts";
import { hand, toCsv } from "@/admin/sameday/export";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchProof, proofRows, type Proof, type ProofRow } from "@/impact/proof";
import { milesOf, poundsOf } from "@/impact/story";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { ocToday } from "@/staff/lib/ocDate";

const SPANS = [{ key: "30", label: "30 days" }, { key: "90", label: "90 days" }, { key: "365", label: "A year" }] as const;
const STATE: Record<Exclude<ProofRow["state"], "measured">, string> = { estimated: "An estimate, and not in the total. The map service didn't answer. We try again each night for a week", no_address: "Not measured. WashHQ's address isn't set", waiting: "Waiting for tonight's measuring", partial: "Not counted. Some stops had no spot on the map", failed: "Not counted. The map couldn't route it" };

/** Ops: every finished route behind the impact numbers customers see. */
export default function ImpactProof() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [span, setSpan] = useState("30"), [got, setGot] = useState<Proof | "old" | null | undefined>(undefined), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const to = ocToday(), from = addDays(to, -Number(span));
  const load = useCallback(async () => { const found = await fetchProof(addDays(ocToday(), -Number(span)), ocToday()); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, [span]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Impact numbers" onBack={goBack} />
      {got === "old" ? <EmptyState testID="proof-old" title="The server doesn't have this yet" body="Apply migration 0129 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="the routes" testID="proof" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  const take = async () => { setBusy(true); try { await hand(`impact-${from}-to-${to}.csv`, toCsv(proofRows(got))); setProblem(null); } catch { setProblem("The file didn't open. Try again."); } setBusy(false); };
  const measured = got.rows.filter((r) => r.state === "measured").length;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Impact numbers" onBack={goBack} />
      <View testID="proof-screen">
        <Pills label="How far back" testID="proof-span" options={SPANS} selected={span} onSelect={setSpan} className="mb-4" />
        <Card elevated className="mb-4">
          <Text variant="headline">{daySpanLabel(from, to)}</Text>
          <View className="mt-3"><Figures>
            <Figure label="Shared routes" value={String(got.trips)} testID="proof-trips" />
            <Figure label="Miles saved" value={got.miles !== null && measured > 0 ? got.miles.toLocaleString("en-US") : DASH} testID="proof-miles" />
            <Figure label="Pounds of CO₂" value={got.co2Kg !== null && measured > 0 ? poundsOf(got.co2Kg) : DASH} />
          </Figures></View>
          <Text variant="body" className={`mt-4 ${got.addsUp ? "" : "text-danger"}`} testID={got.addsUp ? "proof-adds-up" : "proof-off"}>{got.addsUp ? "The rows below add up to these totals. Customers' numbers come from the same place." : "The rows don't add up to the total. Turn impact_card off and tell engineering."}</Text>
          <Text variant="body" className="mt-2">{got.homes >= got.needs ? "Customers see everyone's total." : `Customers see everyone's total at ${got.needs} households. There ${got.homes === 1 ? "is 1" : `are ${got.homes}`} so far.`}</Text>
          {got.confirmed ? null : <Text variant="body" className="mt-2" testID="proof-address">{`Miles stay "coming soon" until WashHQ's real address is set. It's a stand-in now: ${got.washhq ?? "none"}.`}</Text>}
          {got.on ? null : <Text variant="body" className="mt-2">The card is off for customers.</Text>}
        </Card>
        {got.rows.length === 0 ? <EmptyState testID="proof-none" title="No shared routes in this time" body="One counts when a driver finishes laundry and a store order on the same day." action={{ label: "Check again", onPress: () => void load() }} /> : (
          <>
            {got.rows.map((r) => <RowCard key={`${r.day}-${r.driver}`} r={r} />)}
            <Button title="Get the file" variant="secondary" loading={busy} onPress={() => void take()} testID="proof-export" />
            {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
          </>
        )}
      </View>
    </Screen>
  );
}
function RowCard({ r }: { r: ProofRow }) {
  return (
    <Card className="mb-3" testID={`proof-${r.day}`}>
      <Text variant="headline">{`${dayLabel(r.day)}, ${r.driver}`}</Text>
      <Text variant="body" className="mt-1">{`${r.laundry} laundry and ${r.stores} store ${r.stores === 1 ? "pickup" : "pickups"}, ${r.stops} stops`}</Text>
      {r.state === "measured" && r.combined !== null && r.laundryMiles !== null && r.storeMiles !== null && r.saved !== null ? (
        <Text variant="body" className="mt-2">{`${r.laundryMiles} laundry + ${r.storeMiles} store − ${r.combined} together = ${milesOf(r.saved)} saved`}</Text>
      ) : <Text variant="body" className="mt-2">{r.state === "measured" ? "Measured" : STATE[r.state]}</Text>}
      {r.state === "estimated" && r.combined !== null && r.laundryMiles !== null && r.storeMiles !== null ? <Text variant="footnote">{`About ${r.laundryMiles} laundry + ${r.storeMiles} store − ${r.combined} together`}</Text> : null}
      <Text variant="footnote" className="mt-2">{r.orders.join(", ")}</Text>
      {r.measuredAt && r.state === "measured" ? <Text variant="footnote">{`Measured ${momentLabel(r.measuredAt)}`}</Text> : null}
    </Card>
  );
}
