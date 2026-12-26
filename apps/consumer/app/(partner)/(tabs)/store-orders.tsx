import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { clockLabel, whenLabel } from "@rapidual/shared";
import { Badge, Button, Card, ConfirmSheet, EmptyState, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { QtyPill } from "@/components/shop/ProductTile";
import { money } from "@/components/shop/ShopParts";
import { answerOrder, fetchStoreOrders, orderCode, waiting, type MyStore, type OrderItem, type StoreOrder } from "@/partner/data";
import { failure, success, tick } from "@/lib/haptics";
import { fetchGiftNotes } from "@/partner/plus";
import { useToPack } from "@/partner/toPack";
import { SwapPicker } from "@/partner/SwapPicker";
import { Problem, WithStore } from "@/partner/parts";

const EVERY_MS = 20_000;
const SAYS: Record<StoreOrder["state"], string> = { waiting: "Canceled", confirmed: "Confirmed", declined: "You had none of it", missed: "Not answered in time" };

export default function StoreOrders() {
  return <WithStore title="Orders">{(store) => <Orders key={store.id} store={store} />}</WithStore>;
}

function Orders({ store }: { store: MyStore }) {
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; list: StoreOrder[] }>({ status: "loading" });
  const asked = useRef(0);
  const known = useRef<Set<string> | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    const [list, gifts] = await Promise.all([fetchStoreOrders(store.id), fetchGiftNotes(store.id)]);
    if (mine !== asked.current) return;
    setNotes(gifts);
    if (list) {
      const here = list.filter(waiting).map((o) => o.id);
      // One that wasn't here a moment ago. The first look at the screen isn't news.
      if (known.current && here.some((id) => !known.current!.has(id))) { success(); AccessibilityInfo.announceForAccessibility("New order"); }
      known.current = new Set(here);
      useToPack.setState({ count: here.length });
    }
    setState((was) => (list ? { status: "ready", list } : was.status === "ready" ? was : { status: "error" }));
  }, [store.id]);
  // A push says so right away. This covers a phone with pushes off.
  useFocusEffect(useCallback(() => {
    void load();
    const every = setInterval(() => void load(), EVERY_MS);
    return () => clearInterval(every);
  }, [load]));

  if (state.status !== "ready") return <LoadState status={state.status} what="your orders" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="store-orders" />;
  const now = state.list.filter(waiting);
  const ready = state.list.filter((o) => handoff(o));
  const past = state.list.filter((o) => !waiting(o) && !handoff(o));
  if (state.list.length === 0) {
    return <EmptyState testID="store-orders-none" title="No orders yet" body={store.status === "live" ? "We'll send a notification when one comes in." : "They'll show here once your store is approved."} action={{ label: "Check again", onPress: () => void load() }} />;
  }
  return (
    <View testID="store-orders-screen">
      {now.map((o) => <Answer key={o.id} order={o} gift={notes[o.id] ?? null} storeId={store.id} onDone={load} />)}
      {ready.length > 0 ? <Text variant="title2" accessibilityRole="header" className="mt-2 mb-3">Ready for the driver</Text> : null}
      {ready.map((o) => <Handoff key={o.id} order={o} gift={notes[o.id] ?? null} />)}
      {now.length === 0 && ready.length === 0 ? <Card className="mb-4" testID="orders-quiet"><Text variant="headline">Nothing to pack</Text><Text variant="body" className="mt-1">We'll tell you when an order comes in.</Text></Card> : null}
      {past.length > 0 ? <Text variant="title2" accessibilityRole="header" className="mt-2 mb-3">Earlier</Text> : null}
      {past.map((o) => (
        <Card key={o.id} className="mb-3" testID={`past-${o.id}`}>
          <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
            <Text variant="headline">{orderCode(o.id)}</Text>
            <Badge label={o.orderState === "canceled" ? "Canceled" : o.pickedUpAt ? "Picked up" : o.state === "confirmed" ? "Ready for the driver" : SAYS[o.state]} tone="navy" />
          </View>
          <Text variant="footnote" className="mt-1">{whenLabel(o.placedAt)}</Text>
          {o.items.map((i) => <Text key={i.id} variant="body" className="mt-1">{o.state === "confirmed" ? (i.replaces ? `Swapped in: ${i.confirmed} × ${i.name}` : i.confirmed ? `${i.confirmed} × ${i.name}` : `${i.name}, out`) : `${i.qty} × ${i.name}`}</Text>)}
        </Card>
      ))}
    </View>
  );
}

/** Packed, paid for, and not picked up yet. */
const handoff = (o: StoreOrder): boolean => o.state === "confirmed" && o.orderState !== "canceled" && !o.pickedUpAt;

/** What the driver asks for at the counter. The code is big enough to read from the other side of it. */
function Handoff({ order, gift }: { order: StoreOrder; gift: string | null }) {
  const packed = order.items.filter((i) => i.confirmed);
  const out = order.items.filter((i) => !i.confirmed && !i.replaces);
  const n = packed.reduce((sum, i) => sum + (i.confirmed ?? 0), 0);
  return (
    <Card className="mb-3" elevated testID={`ready-${order.id}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="display" accessibilityLabel={`Order ${orderCode(order.id).split("").join(" ")}`} selectable>{orderCode(order.id)}</Text>
        <Badge label={`${n} ${n === 1 ? "item" : "items"}`} tone="navy" />
      </View>
      <Text variant="footnote" className="mt-1">The driver looks for this code on the bag.</Text>
      {packed.map((i) => <Text key={i.id} variant="body" className="mt-1">{i.replaces ? `Swapped in: ${i.confirmed} × ${i.name}` : `${i.confirmed} × ${i.name}`}</Text>)}
      {out.map((i) => <Text key={i.id} variant="footnote" className="mt-1">{`${i.name}, out`}</Text>)}
      {gift ? <Text variant="body" className="mt-3 text-primary" testID={`ready-gift-${order.id}`}>{`Gift card: ${gift}`}</Text> : null}
    </Card>
  );
}

/** One order to pack. It starts at "we have everything", so the usual answer is one tap. */
function Answer({ order, gift, storeId, onDone }: { order: StoreOrder; gift: string | null; storeId: string; onDone: () => Promise<void> }) {
  const [have, setHave] = useState<Record<string, number>>(() => Object.fromEntries(order.items.map((i) => [i.id, i.qty])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const every = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(every); }, []);
  const [swaps, setSwaps] = useState<Record<string, { productId: string; name: string; qty: number }>>({});
  const { colors } = useTheme();
  const large = useLargeText();
  // Only for whoever's packing. Nothing waits on it.
  const [packed, setPacked] = useState<Record<string, boolean>>({});
  const [picking, setPicking] = useState<OrderItem | null>(null);
  const missing = (i: OrderItem) => i.qty - (have[i.id] ?? 0);
  const count = order.items.reduce((n, i) => n + (have[i.id] ?? 0) + (swaps[i.id]?.qty ?? 0), 0);
  const minutes = order.confirmBy ? Math.max(0, Math.ceil((Date.parse(order.confirmBy) - now) / 60_000)) : null;

  // A different count makes the swap wrong, so it's asked again.
  const drop = (id: string) => setSwaps(({ [id]: _gone, ...rest }) => rest);
  const send = async (answer: Record<string, number>) => {
    setBusy(true);
    setError(null);
    const sent = await answerOrder(order.id, storeId, answer, Object.keys(answer).length > 0 ? swaps : {});
    setBusy(false);
    setNone(false);
    if (!sent.ok) { failure(); setError(sent.message); }
    else { success(); await onDone(); }
  };
  return (
    <Card className="mb-4" elevated testID={`order-${order.id}`}>
      <Text variant="title2">{`New order ${orderCode(order.id)}`}</Text>
      {order.confirmBy ? <Text variant="headline" className="text-primary mt-1" testID="answer-by">{`Answer by ${clockLabel(order.confirmBy)}${minutes !== null && minutes <= 60 ? `, ${minutes === 0 ? "less than a minute" : `${minutes} min`} left` : ""}`}</Text> : null}
      {order.items.map((i) => (
        <View key={i.id} className="mt-4 pt-4 border-t border-line">
          <View className={large ? "" : "flex-row items-center"} style={{ gap: 10 }}>
            <Pressable onPress={() => { tick(); setPacked((p) => ({ ...p, [i.id]: !p[i.id] })); }} accessibilityRole="checkbox" accessibilityState={{ checked: packed[i.id] === true }} accessibilityLabel={`${i.name}, ${i.qty} ordered. In the bag`} testID={`packed-${i.id}`} className="flex-1 flex-row items-center active:opacity-70" style={{ minHeight: 56 }}>
              <Ionicons name={packed[i.id] ? "checkmark-circle" : "ellipse-outline"} size={28} color={packed[i.id] ? colors.primary : colors.ink3} />
              <View className="flex-1 ml-3">
                <Text variant="headline">{i.name}</Text>
                <Text variant="footnote" className="mt-0.5">{`${i.qty} ordered, ${money(i.priceCents)} each`}</Text>
              </View>
            </Pressable>
            <QtyPill shelf qty={have[i.id] ?? 0} most={i.qty} name={`${i.name} you have`} onChange={(n) => { setHave((h) => ({ ...h, [i.id]: n })); drop(i.id); }} testID={`have-${i.id}`} />
          </View>
          {i.wantsSwap && missing(i) > 0 ? (
            <View className="mt-3" testID={`swap-${i.id}`}>
              <Text variant="body">{swaps[i.id] ? `Sending ${swaps[i.id]!.qty} × ${swaps[i.id]!.name} instead.` : "They're happy with something similar."}</Text>
              <View className="flex-row flex-wrap mt-2" style={{ gap: 8 }}>
                <Button title={swaps[i.id] ? "Change it" : "Pick a swap"} size="md" variant="secondary" onPress={() => setPicking(i)} testID={`swap-pick-${i.id}`} />
                {swaps[i.id] ? <Button title="No swap" size="md" variant="ghost" onPress={() => drop(i.id)} testID={`swap-none-${i.id}`} /> : null}
              </View>
            </View>
          ) : null}
        </View>
      ))}
      {gift ? (
        <View className="mt-4 rounded-xl bg-primary-soft p-4" testID="answer-gift">
          <Text variant="headline" className="text-primary">It's a gift. Write this on a card</Text>
          <Text variant="body" className="mt-1" selectable>{gift}</Text>
        </View>
      ) : null}
      <Text variant="body" className="mt-4">{`Pack them in one bag and write ${orderCode(order.id)} on it. A driver will come for it.`}</Text>
      <View className="mt-4"><Problem message={error} testID="answer-error" /></View>
      {count > 0
        ? <Button title={`We have ${count === 1 ? "this 1 item" : `these ${count} items`}`} loading={busy && !none} onPress={() => void send(have)} testID="answer-send" />
        : <Button title="We don't have any of it" loading={busy && !none} onPress={() => setNone(true)} testID="answer-zero" />}
      {count > 0 ? <Button title="We don't have any of it" variant="ghost" className="mt-2" disabled={busy} onPress={() => setNone(true)} testID="answer-none" /> : null}
      {picking ? <SwapPicker item={picking} need={missing(picking)} onClose={() => setPicking(null)} onPick={(p, qty) => { setSwaps((s) => ({ ...s, [picking.id]: { productId: p.id, name: p.name, qty } })); setPicking(null); }} /> : null}
      <ConfirmSheet testID="none" open={none} title="None of it?" body="Your part of this order will be canceled, and the customer won't pay for it." confirmLabel="We have none" cancelLabel="Go back" destructive busy={busy} onConfirm={() => void send({})} onCancel={() => setNone(false)} />
    </Card>
  );
}
