import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { clockLabel, whenLabel } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, EmptyState, Screen, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { PriceLine } from "@/components/OrderRows";
import { ShopHeader, money } from "@/components/shop/ShopParts";
import { SupportCall } from "@/components/SupportCall";
import { RateStore } from "@/components/shop/RateStore";
import { cancelShopOrder, fetchShopOrder, orderTotalCents, type ShopOrder, type ShopReceiptLine } from "@/data/shopOrder";
import { orderAgain } from "@/shop/again";
import { LaundryAfter } from "@/shop/LaundryToo";
import { ShopProgress } from "@/shop/ShopProgress";
import { OrderTracking } from "@/shop/OrderTracking";
import { GiftNote } from "@/shop/GiftNote";
import { useShopPlus } from "@/shop/plus";
import { useGoBack } from "@/hooks/useGoBack";
import { confirmShopHold } from "@/lib/payments";
import { outcome } from "@/lib/haptics";

const ENDED: Record<string, string> = {
  customer: "You canceled this.",
  stores: "The stores didn't have what you picked.",
  payment: "Your card didn't go through.",
  unpaid: "Your card was never confirmed.",
};
/** True of every order that ended: the server only charges a confirmed one. */
const NEVER_CHARGED = "You weren't charged. If your bank shows a hold, it goes away in a few days.";

function heading(o: ShopOrder): { title: string; body: string } {
  if (o.state === "placing") return { title: "Finishing your order", body: "We're waiting to hear that your card went through." };
  if (o.state === "placed") return { title: "The stores are checking your items", body: `You'll know${o.confirmBy ? ` by ${clockLabel(o.confirmBy)}` : " soon"}. You only pay for what's coming.` };
  if (o.delivery === "delivered") return { title: "Delivered", body: o.deliveredAt ? `It came ${whenLabel(o.deliveredAt)}.` : "It's at your door." };
  if (o.delivery === "on_the_way") return { title: "On its way", body: "The driver has your order." };
  if (o.delivery === "problem") return { title: "There's a problem with your delivery", body: "We're looking into it and will call you." };
  if (o.delivery === "closed") return { title: "This order is closed", body: "Call us if something isn't right." };
  if (o.state === "confirmed") return { title: "Your order is confirmed", body: "A driver will pick it up and bring it to you." };
  return { title: "Canceled", body: [ENDED[o.endReason ?? ""], NEVER_CHARGED].filter(Boolean).join(" ") };
}

/** One order from local stores: where it is, what's coming, and what they paid. */
export default function ShopOrderPage() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/activity");
  const [state, setState] = useState<{ status: "loading" | "error" | "missing" } | { status: "ready"; order: ShopOrder; receipt: ShopReceiptLine[] }>({ status: "loading" });
  const [asking, setAsking] = useState<{ busy: boolean; error: string | null } | null>(null);
  const asked = useRef(false);
  const plus = useShopPlus();

  const load = useCallback(async () => {
    let found = await fetchShopOrder(id);
    if (found?.order.state === "placing" && !asked.current) {
      // The app may have closed before it could say the card went through.
      asked.current = true;
      if (await confirmShopHold(id)) found = (await fetchShopOrder(id)) ?? found;
    }
    // What's on screen stays when a refresh fails.
    setState((was) => (found ? { status: "ready", ...found } : found === null ? { status: "missing" } : was.status === "ready" ? was : { status: "error" }));
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const moving = state.status === "ready" && (["placing", "placed"].includes(state.order.state) || (state.order.state === "confirmed" && (state.order.delivery === null || ["waiting", "on_the_way", "problem"].includes(state.order.delivery))));
  useEffect(() => {
    if (!moving) return;
    const every = setInterval(() => void load(), 15_000);
    return () => clearInterval(every);
  }, [moving, load]);

  if (state.status !== "ready") {
    return (
      <Screen>
        <ShopHeader onBack={goBack} />
        {state.status === "missing"
          ? <EmptyState testID="shop-order-missing" title="We can't find that order" action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity") }} />
          : <LoadState status={state.status} what="your order" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="shop-order" />}
      </Screen>
    );
  }
  const { order, receipt } = state;
  const { title, body } = heading(order);
  const ended = order.state === "canceled" || order.state === "expired";
  // The server takes a rating for 30 days.
  const canRate = order.delivery === "delivered" && order.deliveredAt !== null && Date.now() - Date.parse(order.deliveredAt) < 30 * 86_400_000;
  const paid = receipt.find((r) => r.kind === "payment" && r.status === "captured");
  const cancelable = order.state === "placing" || (order.state === "placed" && !order.stores.some((s) => s.state === "confirmed"));
  const cancel = async () => {
    setAsking({ busy: true, error: null });
    const problem = outcome(await cancelShopOrder(order.id));
    setAsking(problem ? { busy: false, error: problem } : null);
    void load();
  };
  return (
    <Screen scroll>
      <ShopHeader onBack={goBack} />
      <View testID="shop-order-screen">
        <Text variant="title" accessibilityRole="header" testID="shop-order-title">{title}</Text>
        <Text variant="body" className="mt-2">{body}</Text>
        <ShopProgress order={order} />
        <LaundryAfter orderId={order.id} />
        <OrderTracking orderId={order.id} moving={order.state === "confirmed" && (order.delivery === "waiting" || order.delivery === "on_the_way")} />
        {order.stores.map((s) => (
          <Card key={s.id} className="mt-4" testID={`shop-order-store-${s.id}`}>
            <Text variant="headline">{s.name}</Text>
            {order.items.filter((i) => i.storeId === s.id && i.replaces === null).map((i) => {
              // Before the store answers, or once it's all off, show what was asked for.
              const coming = ended || i.confirmed === null ? i.qty : i.confirmed;
              const swap = order.items.find((x) => x.replaces === i.id);
              return (
                <View key={i.id} className="mt-2">
                  <PriceLine label={coming > 0 ? `${coming} × ${i.name}` : i.name} value={coming > 0 ? money(i.priceCents * coming) : "Out"} />
                  {coming > 0 && coming < i.qty ? <Text variant="footnote" testID={`short-${i.id}`}>{`They only had ${coming} of ${i.qty}`}</Text> : null}
                  {i.refunded > 0 ? <Text variant="footnote">{i.refunded === coming ? "Refunded" : `${i.refunded} refunded`}</Text> : null}
                  {swap ? (
                    <View className="mt-1 pl-3 border-l-2 border-line" testID={`swap-${i.id}`}>
                      <PriceLine label={`Swap: ${swap.confirmed ?? swap.qty} × ${swap.name}`} value={money(swap.priceCents * (swap.confirmed ?? swap.qty))} />
                      {swap.refunded > 0 ? <Text variant="footnote">{swap.refunded === swap.confirmed ? "Refunded" : `${swap.refunded} refunded`}</Text> : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
            {order.state === "placed" ? <Text variant="footnote" className="mt-2">{s.state === "waiting" ? "Checking" : s.state === "confirmed" ? "Packed" : "Nothing in stock"}</Text> : null}
            {canRate && s.state === "confirmed" ? <RateStore orderId={order.id} storeId={s.id} storeName={s.name} rated={s.rating} /> : null}
          </Card>
        ))}
        {ended || order.state === "placing" ? null : <GiftNote orderId={order.id} open={order.state === "placed" && !order.stores.some((s) => s.state === "confirmed")} />}
        {ended ? null : (
          <Card className="mt-4" testID="shop-order-price">
            <PriceLine label="Items" value={money(order.finalItemsCents ?? order.itemsCents)} />
            <PriceLine label="Delivery" value={money(order.deliveryCents)} />
            <PriceLine label="Sales tax" value={money(order.finalTaxCents ?? order.taxCents)} />
            <View className="border-t border-line mt-2 pt-2"><PriceLine strong label={paid ? "Paid" : order.state === "confirmed" ? "Total" : "Held on your card"} value={money(paid?.cents ?? orderTotalCents(order))} /></View>
            {receipt.filter((r) => r.kind === "refund").map((r, n) => <PriceLine key={n} label={r.status === "succeeded" ? "Refunded" : r.status === "failed" ? "Refund delayed" : "Refund on its way"} value={`−${money(r.cents)}`} />)}
          </Card>
        )}
        <Text variant="footnote" className="mt-4">{`Ordered ${whenLabel(order.createdAt)}${order.line1 ? `, to ${order.line1}` : ""}`}</Text>
        {plus && !["placing", "placed"].includes(order.state) ? <Again order={order} /> : null}
        {cancelable ? <Button title="Cancel order" variant="secondary" className="mt-4" onPress={() => setAsking({ busy: false, error: null })} testID="shop-order-cancel" /> : null}
        {ended ? <Button title="See stores" className="mt-4" onPress={() => router.replace("/(tabs)/marketplace")} testID="shop-order-stores" /> : <View className="mt-4"><SupportCall /></View>}
      </View>
      <ConfirmSheet
        testID="shop-cancel" open={asking !== null} title="Cancel this order?" body="It's free, and nothing is charged." confirmLabel="Cancel order" cancelLabel="Keep it" destructive
        busy={asking?.busy ?? false} error={asking?.error ?? null} onConfirm={() => void cancel()} onCancel={() => setAsking(null)}
      />
    </Screen>
  );
}

/** The same things, at today's prices. Says what's gone before leaving, so nothing goes missing quietly. */
function Again({ order }: { order: ShopOrder }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; some: boolean } | null>(null);
  const run = async () => {
    setBusy(true);
    const done = await orderAgain(order);
    setBusy(false);
    if (done && done.missing.length === 0) { router.push("/shop/cart"); return; }
    setSaid(!done ? { text: "That didn't load. Check your connection and try again.", some: false }
      : { text: `${done.missing.join(", ")} ${done.missing.length === 1 ? "isn't" : "aren't"} for sale right now.${done.added > 0 ? " The rest is in your cart." : ""}`, some: done.added > 0 });
  };
  return (
    <View className="mt-4" testID="order-again">
      {said ? <Text variant="body" className="mb-3" accessibilityRole="alert" testID="order-again-said">{said.text}</Text> : null}
      {said?.some ? <Button title="View cart" onPress={() => router.push("/shop/cart")} testID="order-again-cart" />
        : <Button title="Order it again" variant="secondary" loading={busy} onPress={() => void run()} testID="order-again-go" />}
    </View>
  );
}
