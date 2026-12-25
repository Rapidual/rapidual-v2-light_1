import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Card, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { fetchRatings, type Ratings } from "./data";

/** What customers thought. Nothing shows until someone has rated the store. */
export function StoreRatings({ storeId }: { storeId: string }) {
  const [state, setState] = useState<Ratings | "error" | null>(null);
  const load = useCallback(async () => {
    const found = await fetchRatings(storeId);
    setState((was) => (found === undefined ? (was && was !== "error" ? was : "error") : found));
  }, [storeId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state === "error") return <LoadState status="error" what="your ratings" onRetry={() => { setState(null); void load(); }} testID="ratings" />;
  if (!state) return null;
  return (
    <Card className="mb-4" testID="ratings-card">
      <Text variant="headline">{`${state.average.toFixed(1)} out of 5`}</Text>
      <Text variant="footnote" className="mt-0.5">{`From ${state.count.toLocaleString()} ${state.count === 1 ? "order" : "orders"}`}</Text>
      {state.notes.map((n) => (
        <Text key={n.at} variant="body" className="mt-3">
          {`"${n.note}"`}
          <Text variant="footnote">{` ${n.stars} ${n.stars === 1 ? "star" : "stars"}, ${whenLabel(n.at)}`}</Text>
        </Text>
      ))}
    </Card>
  );
}
