import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Badge, Button, Card, EmptyState, Input, Screen, Stepper, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { Choice, PriceLine } from "@/components/OrderRows";
import { ShopHeader, money } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { showPhone } from "@/lib/driverApplication";
import { fetchAdminOrders, refundItems, resolveDelivery, type AdminOrder } from "@/partner/admin";
import { orderCode } from "@/partner/data";
import { Done, Problem } from "@/partner/parts";
import { outcome } from "@/lib/haptics";

const STATE: Record<string, string> = { placed: "Stores are checking", confirmed: "Confirmed", canceled: "Canceled", expired: "Canceled" };
const DELIVERY: Record<string, string> = { waiting: "Needs a driver", on_the_way: "On its way", delivered: "Delivered", problem: "Problem", closed: "Closed" };
const STORE: Record<string, string> = { waiting: "Hasn't answered", confirmed: "Packed", declined: "Had none of it", missed: "Didn't answer in time" };

/** Admin: every order from local stores, and refunds. */
export default function ShopOrdersAdmin() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; list: AdminOrder[] }>({ status: "loading" });
  const load = useCallback(async () => {
    const list = await fetchAdminOrders();
    setState((was) => (list ? { status: "ready", list } : was.status === "ready" ? was : { status: "error" }));
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  return (
    <Screen scroll>
      <ShopHeader title="Store orders" onBack={goBack} />
      {state.status !== "ready" ? <LoadState status={state.status} what="store orders" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="shop-orders" />
        : state.list.length === 0 ? <EmptyState testID="shop-orders-none" title="No store orders yet" action={{ label: "Check again", onPress: () => void load() }} />
          : state.list.map((o) => <OrderCard key={o.id} order={o} onChange={load} />)}
    </Screen>
  );
}

function OrderCard({ order: o, onChange }: { order: AdminOrder; onChange: () => Promise<void> }) {
  const [refunding, setRefunding] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const left = o.stores.some((s) => s.items.some((i) => (i.confirmed ?? 0) > i.refunded));
  return (
    <Card className="mb-4" testID={`shop-order-${o.id}`}>
      <Badge label={o.delivery === "waiting" && o.driver ? "Assigned" : o.delivery === "on_the_way" && !o.driver ? "Needs a driver" : DELIVERY[o.delivery ?? ""] ?? STATE[o.state] ?? o.state} tone={o.delivery === "problem" ? "danger" : "navy"} />
      <Text variant="title2" className="mt-2">{orderCode(o.id)}</Text>
      <Text variant="body" className="mt-0.5">{[o.customer ?? "Deleted account", o.phone ? showPhone(o.phone.replace(/\D/g, "").slice(-10)) : null].filter(Boolean).join(", ")}</Text>
      {o.address ? <Text variant="body">{o.address}</Text> : null}
      <Text variant="footnote" className="mt-0.5">{[whenLabel(o.placedAt), o.driver ? `Driver: ${o.driver}` : null].filter(Boolean).join(" · ")}</Text>
      {o.delivery === "problem" ? <Settle id={o.id} onChange={onChange} /> : null}
      {o.stores.map((s) => (
        <View key={s.id} className="mt-4 pt-4 border-t border-line">
          <Text variant="headline">{s.name}</Text>
          <Text variant="footnote" className="mt-0.5">{[STORE[s.state] ?? s.state, s.phone ? showPhone(s.phone) : null].filter(Boolean).join(" · ")}</Text>
          {s.items.map((i) => <Text key={i.id} variant="body" className="mt-1">{`${i.confirmed === null ? i.qty : i.confirmed} × ${i.name}${i.confirmed !== null && i.confirmed < i.qty ? `, of ${i.qty}` : ""}${i.refunded > 0 ? `, ${i.refunded} refunded` : ""}`}</Text>)}
        </View>
      ))}
      {o.paidCents > 0 ? (
        <View className="mt-4 pt-3 border-t border-line">
          <PriceLine label="Paid" value={money(o.paidCents)} />
          {o.refundedCents > 0 ? <PriceLine label="Refunded" value={money(o.refundedCents)} /> : null}
        </View>
      ) : null}
      {sent !== null ? <View className="mt-3"><Done>{`${money(sent)} is going back to their card.`}</Done></View> : null}
      {refunding ? <Refund order={o} onCancel={() => setRefunding(false)} onDone={async (cents) => { setSent(cents); setRefunding(false); await onChange(); }} />
        : o.paidCents > 0 && left ? <Button title="Refund something" variant="secondary" size="md" className="mt-3" onPress={() => { setSent(null); setRefunding(true); }} testID="refund-start" /> : null}
    </Card>
  );
}

/** A delivery that went wrong waits here until someone decides. */
function Settle({ id, onChange }: { id: string; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState<"again" | "close" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: "again" | "close") => {
    setBusy(what);
    const problem = outcome(await resolveDelivery(id, what === "again"));
    setError(problem);
    if (!problem) await onChange();
    setBusy(null);
  };
  return (
    <View className="mt-4" testID="settle">
      <Text variant="body" className="mb-3">Call the customer. Then send it out again, or refund it below and close it.</Text>
      <Problem message={error} testID="settle-error" />
      <Button title="Send it out again" size="md" loading={busy === "again"} disabled={busy === "close"} onPress={() => void run("again")} testID="settle-again" />
      <Button title="Close it" size="md" variant="secondary" className="mt-2" loading={busy === "close"} disabled={busy === "again"} onPress={() => void run("close")} testID="settle-close" />
    </View>
  );
}

function Refund({ order, onCancel, onDone }: { order: AdminOrder; onCancel: () => void; onDone: (cents: number) => Promise<void> }) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [who, setWho] = useState<"store" | "us" | null>(null);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = Object.entries(counts).filter(([, qty]) => qty > 0).map(([id, qty]) => ({ id, qty }));
  const send = async () => {
    setTried(true);
    setError(null);
    if (items.length === 0 || !who || note.trim().length < 2) return;
    setBusy(true);
    const answer = await refundItems(order.id, items, note.trim(), who === "store");
    if ("cents" in answer) await onDone(answer.cents);
    else { setError(answer.message); setBusy(false); }
  };
  return (
    <View className="mt-4 pt-4 border-t border-line" testID="refund-form">
      <Text variant="headline">What should come back?</Text>
      {order.stores.flatMap((s) => s.items).filter((i) => (i.confirmed ?? 0) > i.refunded).map((i) => (
        <View key={i.id} className="mt-3 items-start">
          <Text variant="body" className="mb-2">{i.name}</Text>
          <Stepper value={counts[i.id] ?? 0} min={0} max={(i.confirmed ?? 0) - i.refunded} onChange={(n) => setCounts((c) => ({ ...c, [i.id]: n }))} label={`How many of ${i.name}`} testID={`refund-${i.id}`} />
        </View>
      ))}
      {tried && items.length === 0 ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick at least one item</Text> : null}
      <Text variant="headline" className="mt-5">Who pays for it?</Text>
      <Choice on={who === "store"} title="The store" detail="Wrong, missing, or broken when they packed it" onPress={() => setWho("store")} testID="refund-store" />
      <Choice on={who === "us"} title="Rapidual" detail="Lost or broken on the way" onPress={() => setWho("us")} testID="refund-us" />
      {tried && !who ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick one</Text> : null}
      <Input className="mt-5" label="What happened?" value={note} onChangeText={setNote} maxLength={300} multiline error={tried && note.trim().length < 2 ? "Say what happened" : undefined} testID="refund-note" />
      <Problem message={error} testID="refund-error" />
      <Text variant="footnote" className="mb-3">The sales tax on it goes back too. So does delivery, if nothing is left.</Text>
      <Button title="Send the refund" loading={busy} onPress={() => void send()} testID="refund-send" />
      <Button title="Go back" variant="ghost" className="mt-2" disabled={busy} onPress={onCancel} testID="refund-back" />
    </View>
  );
}
