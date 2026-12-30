import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, EmptyState, Screen, Text, useLargeText } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { PriceLine } from "@/components/OrderRows";
import { AskAbout } from "@/components/order/AskAbout";
import { SupportCall } from "@/components/SupportCall";
import { useGoBack } from "@/hooks/useGoBack";
import { useOnActive } from "@/hooks/useOnActive";
import { outcome } from "@/lib/haptics";
import { shownCode } from "@/lib/promo";
import { confirmShopHold } from "@/lib/payments";
import { cancelOrder, fetchDoorPhoto, fetchOrder, isMoving, type Order, type OrderLine, type ReceiptLine } from "@/sameday/data";
import { OrderAgain } from "@/saved/OrderAgain";
import { RateIt } from "@/saved/RateIt";
import { useSavedOn } from "@/saved/data";
import { Disclosure, Header, Photo, StoreName, money } from "@/sameday/parts";
import { Progress } from "@/sameday/Progress";
import { Timeline } from "@/updates/Timeline";
import { useTimeline } from "@/updates/data";
import { SwapCard } from "@/sameday/SwapCard";
import { Tracking } from "@/sameday/Tracking";
import { useShop } from "@/sameday/useSameDay";
import { whenInside } from "@/sameday/words";

const ENDED: Record<string, string> = {
  customer: "You canceled this.", stores: "We couldn't get what you picked.", late: "We couldn't get to this in time. We're sorry.",
  payment: "Your card didn't go through.", unpaid: "Your card was never confirmed.",
};
/** True of every order that ended: the server only charges one it bought something for. */
const NEVER_CHARGED = "You weren't charged. If your bank shows a hold, it goes away in a few days.";

export function heading(o: Order): { title: string; body: string } {
  const day = o.deliverOn ? whenInside(o.deliverOn, o.withLaundry !== null) : "soon";
  if (o.state === "placing") return { title: "Finishing your order", body: "We're waiting to hear that your card went through." };
  if (o.state === "placed" && o.offers.some((f) => f.status === "asked")) return { title: "Something's out", body: "We found something close. It's your call." };
  if (o.state === "placed" && o.startedAt) return { title: "We're buying your order", body: `We'll tell you when it's placed. Arriving ${day}.` };
  if (o.state === "placed") return { title: "We've got your order", body: `We'll buy it at the store next. Arriving ${day}.` };
  if (o.delivery === "delivered") return { title: "Delivered", body: o.deliveredAt ? `It came ${whenLabel(o.deliveredAt)}.` : "It's at your door." };
  if (o.delivery === "on_the_way") return { title: "On its way", body: "Your driver has it." };
  if (o.delivery === "problem") return { title: "There's a problem with your delivery", body: "We're looking into it and will call you." };
  if (o.delivery === "closed") return { title: "This order is closed", body: "Call us if something isn't right." };
  if (o.state === "confirmed") return { title: "It's bought", body: o.stores.some((s) => s.state === "confirmed" && !s.ready) ? "The store is getting it ready for your driver." : "A driver will pick it up and bring it to you." };
  return { title: "Canceled", body: [ENDED[o.endReason ?? ""], NEVER_CHARGED].filter(Boolean).join(" ") };
}

/** One order: where it is, what's coming, any question we have, and the receipt. */
export default function OrderPage() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/activity");
  const { shop } = useShop();
  const savedOn = useSavedOn(), line = useTimeline("store", id);
  const [state, setState] = useState<{ status: "loading" | "error" | "missing" } | { status: "ready"; order: Order; receipt: ReceiptLine[] }>({ status: "loading" });
  const [asking, setAsking] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const asked = useRef(false);
  const load = useCallback(async () => {
    let found = await fetchOrder(id);
    if (found?.order.state === "placing" && !asked.current) {
      // The app may have closed before it could say the card went through.
      asked.current = true;
      if (await confirmShopHold(id)) found = (await fetchOrder(id)) ?? found;
    }
    // What's on screen stays when a refresh fails.
    setState((was) => (found ? { status: "ready", ...found } : found === null ? { status: "missing" } : was.status === "ready" ? was : { status: "error" }));
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // A question with a clock on it can be answered or over by the time they're back.
  useOnActive(() => { void load(); });
  const order = state.status === "ready" ? state.order : null, moving = order !== null && isMoving(order), waiting = order?.offers.some((o) => o.status === "asked") ?? false;
  useEffect(() => {
    if (!moving) return;
    // A question on screen has a clock on it.
    const every = setInterval(() => void load(), waiting ? 6_000 : 12_000);
    return () => clearInterval(every);
  }, [moving, waiting, load]);
  const delivered = order?.delivery === "delivered";
  useEffect(() => { if (delivered) void fetchDoorPhoto(id).then(setPhoto); }, [delivered, id]);

  if (state.status !== "ready") {
    return (
      <Screen>
        <Header onBack={goBack} />
        {state.status === "missing" ? <EmptyState testID="order-missing" title="We can't find that order" action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity") }} />
          : <LoadState status={state.status} what="your order" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="order" />}
      </Screen>
    );
  }
  const { order: o, receipt } = state, { title, body } = heading(o);
  const ended = o.state === "canceled" || o.state === "expired";
  const paid = receipt.find((r) => r.kind === "payment" && r.status === "captured"), refunds = receipt.filter((r) => r.kind === "refund" && r.status !== "failed");
  const cancelable = o.state === "placing" || (o.state === "placed" && o.startedAt === null);
  const chains = shop.status === "ready" ? shop.data?.chains ?? [] : [];
  const cancel = async () => {
    setAsking({ busy: true, error: null });
    const problem = outcome(await cancelOrder(o.id));
    setAsking(problem ? { busy: false, error: problem } : null);
    void load();
  };
  return (
    <Screen scroll onRefresh={load}>
      <Header onBack={goBack} />
      <View testID="order-screen">
        <Text variant="title" accessibilityRole="header" testID="order-title">{title}</Text>
        <Text variant="body" className="mt-2">{body}</Text>
        {o.state === "placed" ? o.offers.filter((f) => f.status === "asked").map((f) => { const line = o.lines.find((l) => l.id === f.itemId); return line ? <SwapCard key={f.id} offer={f} line={line} onAnswered={() => void load()} /> : null; }) : null}
        {line && !line.ended ? <View className="mt-6"><Timeline line={line} /></View> : <Progress order={o} />}
        <Tracking orderId={o.id} moving={o.state === "confirmed" && (o.delivery === "waiting" || o.delivery === "on_the_way")} />
        {photo ? (
          <Card className="mt-4" testID="order-photo">
            <Text variant="headline">At your door</Text>
            <Image source={{ uri: photo }} contentFit="cover" accessibilityLabel="The photo your driver took of this delivery" style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: 14, marginTop: 10 }} />
          </Card>
        ) : null}
        {delivered && savedOn ? <Card className="mt-4"><RateIt kind="store" id={o.id} /></Card> : null}
        {o.stores.map((s) => (
          <Card key={s.id} className="mt-4" testID={`order-store-${s.id}`}>
            <StoreName name={s.name} url={chains.find((c) => c.name === s.name)?.logo ?? null} />
            {o.lines.filter((l) => l.storeId === s.id && l.replaces === null).map((l) => <Bought key={l.id} line={l} swap={o.lines.find((x) => x.replaces === l.id) ?? null} skipped={o.offers.some((f) => f.itemId === l.id && (f.status === "skipped" || f.status === "expired"))} ended={ended} />)}
          </Card>
        ))}
        {ended ? null : (
          <Card className="mt-4" testID="order-price">
            <Text variant="headline" className="mb-1">{o.finalItemsCents === null ? "Estimate" : "Receipt"}</Text>
            <PriceLine label="Items" value={money(o.finalItemsCents ?? o.itemsCents)} />
            <PriceLine label={o.finalTaxCents === null ? "Estimated tax" : "Tax"} value={money(o.finalTaxCents ?? o.taxCents)} />
            <PriceLine label={o.withLaundry ? "Delivery, with laundry" : "Delivery"} value={money(o.deliveryCents + o.deliveryOffCents)} />
            {o.code && o.deliveryOffCents > 0 ? <PriceLine label={`${shownCode(o.code)}, off delivery`} value={`−${money(o.deliveryOffCents)}`} /> : null}
            <View className="border-t border-line mt-2 pt-2"><PriceLine strong label={paid ? "You paid" : o.finalItemsCents === null ? "Estimated total" : "Total"} value={money(paid?.cents ?? (o.finalItemsCents ?? o.itemsCents) + (o.finalTaxCents ?? o.taxCents) + o.deliveryCents)} /></View>
            {refunds.map((r, i) => <PriceLine key={i} label={r.status === "succeeded" ? "Refunded" : "Refund on its way"} value={money(r.cents)} />)}
            {o.finalItemsCents === null ? <Text variant="footnote" className="mt-2">{`${money(o.itemsCents + o.taxCents + o.deliveryCents + o.bufferCents)} is held on your card. You pay the store's receipt plus delivery.`}</Text>
              : paid && o.bufferCents > 0 ? <Text variant="footnote" className="mt-2" testID="order-released">{`We held ${money(o.itemsCents + o.taxCents + o.deliveryCents + o.bufferCents)}. The rest is released, and your bank may take a few days to show it.`}</Text> : null}
          </Card>
        )}
        <OrderAgain order={o} className="mt-4" />
        {savedOn && o.state === "confirmed" ? (
          <View className="mt-2">
            <Button title="See the receipt" variant="secondary" onPress={() => router.push(`/receipt/${o.withLaundry ?? o.id}`)} testID="order-receipt" />
            <Button title="Something's wrong" variant="ghost" className="mt-2" onPress={() => router.push(`/shop/report/${o.id}`)} testID="order-help" />
          </View>
        ) : null}
        {ended || o.state === "placing" ? null : <AskAbout orderId={o.id} />}
        {cancelable ? <Button title="Cancel this order" variant="ghost" className="mt-4" onPress={() => setAsking({ busy: false, error: null })} testID="order-cancel" /> : null}
        <View className="mt-4"><SupportCall /></View>
        <Disclosure className="mt-6" />
      </View>
      <ConfirmSheet testID="cancel-order" open={asking !== null} title="Cancel this order?" body="It's free, and nothing is charged." confirmLabel="Cancel order" cancelLabel="Keep it" destructive busy={asking?.busy ?? false} error={asking?.error ?? null} onConfirm={() => void cancel()} onCancel={() => setAsking(null)} />
    </Screen>
  );
}

function Bought({ line: l, swap, skipped, ended }: { line: OrderLine; swap: OrderLine | null; skipped: boolean; ended: boolean }) {
  const large = useLargeText();
  // Until it's bought, show what was asked for.
  const known = l.bought !== null && !ended, coming = known ? l.bought! : l.qty;
  const out = known ? coming === 0 : swap !== null || skipped;
  const row = (x: OrderLine, n: number, note: string | null, off: boolean) => (
    <View className={large ? "" : "flex-row items-center"} style={{ gap: 12 }}>
      <View style={{ opacity: off ? 0.45 : 1 }}><Photo url={x.image} size={56} radius={12} /></View>
      <View style={{ flex: large ? undefined : 1 }}>
        <Text variant="body">{`${n > 0 ? `${n} × ` : ""}${x.name}`}</Text>
        {note ? <Text variant="footnote" testID={`note-${x.id}`}>{note}</Text> : null}
      </View>
      <Text variant="body" style={{ fontVariant: ["tabular-nums"] }}>{off ? "Out" : money(x.lineCents ?? x.priceCents * n)}</Text>
    </View>
  );
  const back = (x: OrderLine) => (x.refunded > 0 ? (x.refunded === x.bought ? "Refunded" : `${x.refunded} refunded`) : null);
  return (
    <View className="mt-3 pt-3 border-t border-line" testID={`order-line-${l.id}`}>
      {row(l, out ? 0 : coming, back(l) ?? (out ? "You won't pay for this" : known && coming < l.qty ? `They only had ${coming} of ${l.qty}` : l.detail), out)}
      {swap && !(known && swap.bought === 0) ? <View className="mt-3 pl-3 border-l-2 border-line" testID={`swapped-${l.id}`}>{row(swap, swap.bought ?? swap.qty, back(swap) ?? "Swapped, with your OK", false)}</View> : null}
    </View>
  );
}
