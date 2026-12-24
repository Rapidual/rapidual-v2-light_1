import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { ListGroup, ListRow, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { money } from "@/components/shop/ShopParts";
import { fetchBestSellers, type BestSeller } from "./data";

/** What sold in the last 30 days. A store with no sales yet sees nothing here. */
export function BestSellers({ storeId }: { storeId: string }) {
  const [list, setList] = useState<BestSeller[] | "error" | null>(null);
  const load = useCallback(async () => {
    const found = await fetchBestSellers(storeId);
    setList((was) => found ?? (Array.isArray(was) ? was : "error"));
  }, [storeId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (list === "error") return <LoadState status="error" what="your best sellers" onRetry={() => { setList(null); void load(); }} testID="best" />;
  if (!list || list.length === 0) return null;
  return (
    <>
      <Text variant="title2" accessibilityRole="header" className="mt-2">Best sellers</Text>
      <Text variant="footnote" className="mt-0.5 mb-3">The last 30 days, less refunds</Text>
      <ListGroup className="mb-4">{list.map((b, i) => <ListRow key={`${b.name}-${i}`} title={b.name} detail={`${b.sold.toLocaleString()} sold`} value={money(b.cents)} testID="best-row" />)}</ListGroup>
    </>
  );
}
