import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { addDays, dayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Screen, Text } from "@rapidual/ui";
import { DASH, Figure, Figures } from "@/admin/parts";
import { co2Words, exportReport, fetchReport, type ReportAnswer } from "@/building/data";
import { useHere } from "@/building/store";
import { LoadState } from "@/components/LoadState";
import { PriceLine } from "@/components/OrderRows";
import { Pills } from "@/partner/parts";
import { ocToday } from "@/staff/lib/ocDate";

const SPAN = [{ key: "30", label: "30 days" }, { key: "90", label: "90 days" }, { key: "365", label: "1 year" }] as const;

/** What the building's residents did with us, and what sharing trips saved. Every number is counted from finished stops. */
export default function BuildingReport() {
  const here = useHere();
  const [span, setSpan] = useState<(typeof SPAN)[number]["key"]>("90");
  const [got, setGot] = useState<ReportAnswer | "old" | null | undefined>(undefined), [problem, setProblem] = useState<string | null>(null);
  const id = here?.id ?? null, to = ocToday(), from = addDays(to, -Number(span));
  const load = useCallback(async () => { if (id) setGot(await fetchReport(id, from, to)); }, [id, from, to]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!here) return null;
  return (
    <Screen scroll onRefresh={load}>
      <View testID="building-report-screen">
        <Text variant="title" accessibilityRole="header" className="mt-2 mb-4">{here.name}</Text>
        <Pills label="How far back" testID="report-span" options={SPAN} selected={span} onSelect={(k) => { setGot(undefined); setSpan(k as typeof span); }} className="mb-4" />
        {!got || got === "old" ? <LoadState status={got === undefined ? "loading" : "error"} what="the report" testID="report" onRetry={() => { setGot(undefined); void load(); }} /> : got.few ? (
          <EmptyState testID="report-few" title="Not enough homes yet" body={`Numbers show once ${got.needs} homes have used Rapidual here. That keeps any one resident private.`} action={{ label: "Check again", onPress: () => void load() }} />
        ) : (
          <>
            <Text variant="footnote" className="mb-3">{`${dayLabel(got.from)} to ${dayLabel(got.to)}`}</Text>
            <Card elevated className="mb-4" testID="report-use">
              <Text variant="headline" className="mb-3">Residents</Text>
              <Figures>
                <Figure label="Homes" value={got.homes === null ? DASH : String(got.homes)} note={got.homes === null ? "Fewer than 3" : undefined} testID="report-homes" />
                <Figure label="Homes, all time" value={String(got.homesEver)} note={got.units ? `${Math.round((got.homesEver / got.units) * 100)}% of ${got.units} units` : undefined} testID="report-ever" />
              </Figures>
              <View className="mt-4">
                <PriceLine label="Laundry pickups" value={String(got.pickups)} />
                <PriceLine label="Laundry returns" value={String(got.returns)} />
                <PriceLine label="Store deliveries" value={String(got.stores)} />
                <PriceLine label="Handled at your desk" value={String(got.desk)} />
              </View>
            </Card>
            <Card elevated className="mb-4" testID="report-green">
              <Text variant="headline" className="mb-1">Fewer trips</Text>
              <Text variant="body" className="mb-3">{co2Words(got)}</Text>
              <PriceLine label="Stops at your building" value={String(got.stops)} />
              <PriceLine label="Driver visits" value={String(got.visits)} />
              <PriceLine label="Shared trips" value={String(got.trips)} />
              {got.measured && got.waiting > 0 ? <PriceLine label="Not measured yet" value={String(got.waiting)} /> : null}
              <Text variant="footnote" className="mt-2">A shared trip is one driver doing laundry and store runs on the same route. Miles are measured on real roads the night after. CO₂ is 400 grams a mile, from the EPA.</Text>
            </Card>
            {got.code ? (
              <Card elevated className="mb-4" testID="report-code">
                <Text variant="headline" className="mb-1">{`Your code, ${got.code}`}</Text>
                <PriceLine label="Used" value={got.codeUses === null ? DASH : String(got.codeUses)} />
                <PriceLine label="Paid laundry orders" value={got.codePaid === null ? DASH : String(got.codePaid)} />
              </Card>
            ) : null}
            <Button title="Export for your sustainability report" variant="secondary" onPress={() => void exportReport(got).then(setProblem)} testID="report-export" />
            {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
          </>
        )}
      </View>
    </Screen>
  );
}
