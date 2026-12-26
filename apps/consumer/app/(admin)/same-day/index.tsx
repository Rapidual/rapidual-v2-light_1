import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, EmptyState, Screen, Text } from "@rapidual/ui";
import { fetchQueue, type OpsOrder } from "@/admin/sameday/data";
import { OrderCard } from "@/admin/sameday/OrderCard";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";

const done = (o: OpsOrder) => o.state === "canceled" || o.delivery === "delivered" || o.delivery === "closed";

/** Ops: orders whose money is already held, the ones to buy first at the top. One that isn't paid for never gets here. */
export default function SameDayQueue() {
  const router = useRouter();
  const goBack = useGoBack("/(admin)/admin-account");
  const [tab, setTab] = useState<"open" | "done">("open");
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; waiting: number; orders: OpsOrder[] }>({ status: "loading" });
  const load = useCallback(async () => {
    const found = await fetchQueue();
    setState((was) => (found ? { status: "ready", ...found } : was.status === "ready" ? was : { status: "error" }));
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => { const every = setInterval(() => void load(), 20_000); return () => clearInterval(every); }, [load]);
  const list = state.status === "ready" ? state.orders.filter((o) => done(o) === (tab === "done")) : [];
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Same-day orders" onBack={goBack} />
      <View className="mb-4"><Button title="Retailers and items" variant="secondary" size="md" onPress={() => router.push("/same-day/stores")} testID="ops-stores" /></View>
      <Pills label="Which orders" testID="ops-tab" className="mb-4" options={[{ key: "open", label: "To do" }, { key: "done", label: "Done" }]} selected={tab} onSelect={(k) => setTab(k === "done" ? "done" : "open")} />
      {state.status !== "ready" ? <LoadState status={state.status} what="the orders" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="same-day" /> : (
        <>
          {tab === "open" && state.waiting > 0 ? <Text variant="footnote" className="mb-3" testID="ops-unpaid">{`${state.waiting} more ${state.waiting === 1 ? "is" : "are"} waiting for a card. ${state.waiting === 1 ? "It shows" : "They show"} here once the money is held.`}</Text> : null}
          {list.length === 0 ? <EmptyState testID="same-day-none" title={tab === "open" ? "Nothing to buy right now" : "Nothing finished yet"} action={{ label: "Check again", onPress: () => void load() }} /> : list.map((o) => <OrderCard key={o.id} order={o} onChange={load} />)}
        </>
      )}
    </Screen>
  );
}
