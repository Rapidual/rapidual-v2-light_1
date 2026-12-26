import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { randomUUID } from "expo-crypto";
import { useFocusEffect, useRouter } from "expo-router";
import { timeLabel, type Address } from "@rapidual/shared";
import { Button, Card, Input, Text, useTheme } from "@rapidual/ui";
import { addressInArea, canBookAddress } from "@/components/booking/model";
import { LoadState } from "@/components/LoadState";
import { Choice, PriceLine } from "@/components/OrderRows";
import { cancelShopOrder, quoteShopOrder, type ShopQuote } from "@/data/shopOrder";
import { fetchAddresses } from "@/lib/addresses";
import { defaultSavedAddress } from "@/lib/homeAddress";
import { success } from "@/lib/haptics";
import { holdForShopOrder } from "@/lib/payments";
import { pickupPrice } from "@/lib/promo";
import { LaundryInCart } from "@/shop/LaundryToo";
import { daysWords, deliversToday, useShopDays } from "@/shop/today";
import { useLaundryToo } from "@/shop/laundry";
import { usePromo } from "@/store/promo";
import { useShopCart } from "@/store/shopCart";
import { money } from "./ShopParts";

const REASONS: Partial<Record<NonNullable<ShopQuote["problem"]>, (q: ShopQuote, days: readonly number[]) => string>> = {
  off: () => "You can't order from local stores yet. We'll keep your cart.",
  address: () => "Check the pin on this address first.",
  area: () => "We don't deliver store orders to this address yet.",
  closed: (_q, days) => `${days.length === 0 || deliversToday(days) ? "We're closed today." : `Store orders go out ${daysWords(days)}.`} We'll keep your cart.`,
  gone: () => "Something here isn't for sale anymore.",
  stock: (q) => `There aren't enough of ${q.name ?? "one item"} left.`,
  stores: () => "That's too many stores for one trip. Take one out.",
  store_closed: (q) => `${q.name ?? "A store"} is closed or about to close. We'll keep your cart.`,
  hours: (q) => (q.from && q.until ? `You can order from ${timeLabel(q.from)} to ${timeLabel(q.until)}. We'll keep your cart.` : "It's too late to order today. We'll keep your cart."),
  minimum: (q) => `Add ${money(q.minimumCents - q.itemsCents)} more. The smallest order is ${money(q.minimumCents)}.`,
};

/**
 * Where it goes, what it costs, and the button. The price is always the server's.
 * The cart decides where they sit: `body` scrolls with the items, and `bar` stays at the bottom.
 */
export function Checkout({ items, blocked, children }: { children: (parts: { body: ReactNode; bar: ReactNode }) => ReactNode; items: readonly { productId: string; qty: number; ifOut?: "refund" | "swap" }[]; /** Something above has to be settled first. */ blocked: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const days = useShopDays();
  const [addresses, setAddresses] = useState<Address[] | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<{ for: string; value: ShopQuote | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One order, one id. A second tap or a retry after losing signal is the same order.
  const [requestId, setRequestId] = useState(randomUUID);
  const load = useCallback(() => { void fetchAddresses().then(setAddresses); }, []);
  useFocusEffect(load);
  const address = addresses ? addresses.find((a) => a.id === chosen) ?? defaultSavedAddress(addresses) : null;
  const usable = address && canBookAddress(address) ? address.id : null;

  const [tries, setTries] = useState(0);
  const key = `${usable}|${tries}|${items.map((i) => `${i.productId}:${i.qty}`).join(",")}`;
  const latest = useRef(items);
  useEffect(() => { latest.current = items; });
  useEffect(() => {
    if (!usable) return;
    let current = true;
    // Tapping + three times asks once.
    const wait = setTimeout(() => void quoteShopOrder(usable, latest.current).then((value) => { if (current) setQuote({ for: key, value }); }), 300);
    return () => { current = false; clearTimeout(wait); };
  }, [usable, key]);
  const fresh = quote?.for === key ? quote.value : undefined;
  const shown = fresh ?? quote?.value ?? null;

  const laundryBags = useLaundryToo((s) => s.bags);
  const promo = usePromo((s) => s.promo);

  const place = async () => {
    if (busy || !usable || !fresh || fresh.totalCents === null) return;
    setBusy(true);
    setError(null);
    const held = await holdForShopOrder({ requestId, addressId: usable, items: [...items], seenCents: fresh.totalCents, instructions: note.trim() });
    if (held.ok) {
      // The order is in. Its page books the laundry next, so neither one waits on the other.
      useLaundryToo.getState().ordered(held.orderId);
      useShopCart.getState().remove(items.map((i) => i.productId));
      success();
      router.replace(`/shop/order/${held.orderId}`);
      return;
    }
    // Nothing is held. Let that one go, so changing the cart starts a fresh one.
    if (held.orderId) await cancelShopOrder(held.orderId);
    setRequestId(randomUUID());
    setBusy(false);
    setError(held.message);
    if (held.code && !["canceled", "app"].includes(held.code)) setTries((n) => n + 1);
  };

  const only = (body: ReactNode) => <>{children({ body, bar: null })}</>;
  if (addresses === undefined) return only(<LoadState status="loading" what="your address" onRetry={load} testID="checkout-address" />);
  if (addresses === null) return only(<LoadState status="error" what="your address" onRetry={load} testID="checkout-address" />);
  if (!address || !usable) {
    return only(
      <Card testID="checkout-no-address">
        <Text variant="headline">Where should it go?</Text>
        {address ? <Text variant="body" className="mt-1">{addressInArea(address) ? `We couldn't check ${address.line1}. Add it again, and pick it from the list.` : `We don't deliver to ${address.line1} yet.`}</Text> : null}
        <Button title="Add an address" className="mt-3" onPress={() => router.push("/address/search")} testID="checkout-add-address" />
      </Card>,
    );
  }
  if (quote?.for === key && !fresh) return only(<LoadState status="error" what="the total" onRetry={() => setTries((n) => n + 1)} testID="checkout" />);
  if (!shown) return only(<LoadState status="loading" what="the total" onRetry={() => undefined} testID="checkout" />);
  if (shown.problem === "off") return only(<Card testID="checkout-off"><PriceLine label="Items" value={money(shown.itemsCents)} strong /><Text variant="body" className="mt-2">{REASONS.off!(shown, days)}</Text></Card>);
  // The cart already says what to do about stores that are too far apart, or something that's gone.
  const reason = shown.problem && !blocked ? REASONS[shown.problem]?.(shown, days) ?? null : null;
  const body = (
    <View>
      <LaundryInCart addressId={usable} />
      <Text variant="title2" accessibilityRole="header" className="mt-2">Deliver to</Text>
      <Pressable
        testID="checkout-address" onPress={() => setChoosing(!choosing)} accessibilityRole="button" accessibilityState={{ expanded: choosing }}
        accessibilityLabel={`${address.label}, ${address.line1}, ${address.city}. Change address`} className="flex-row items-center py-3" style={{ minHeight: 60 }}
      >
        <View className="flex-1 mr-3">
          <Text variant="headline">{address.line1}</Text>
          <Text variant="footnote" className="mt-0.5">{address.label} · {address.city} {address.zip}</Text>
        </View>
        <Ionicons name={choosing ? "chevron-up" : "chevron-down"} size={20} color={colors.ink3} />
      </Pressable>
      {choosing ? (
        <View className="mb-2">
          {addresses.filter(canBookAddress).map((a) => <Choice key={a.id} testID={`checkout-address-${a.id}`} on={a.id === address.id} title={a.line1} detail={`${a.label} · ${a.city} ${a.zip}`} onPress={() => { setChoosing(false); setChosen(a.id); }} />)}
          <Button title="Add an address" variant="ghost" className="mt-1" onPress={() => router.push("/address/search")} />
        </View>
      ) : null}
      <Input label="Note for the driver (optional)" value={note} onChangeText={setNote} placeholder="Gate code, unit, where to park" maxLength={300} multiline testID="checkout-note" />
      <Card testID="checkout-price">
        <PriceLine label="Items" value={money(shown.itemsCents)} />
        <PriceLine label="Delivery" value={money(shown.deliveryCents)} />
        {shown.taxCents !== null ? <PriceLine label="Sales tax" value={money(shown.taxCents)} /> : null}
        {shown.totalCents !== null ? <View className="border-t border-line mt-2 pt-2"><PriceLine strong label="Total" value={money(shown.totalCents)} /></View> : null}
        {laundryBags !== null ? <View className="mt-1"><PriceLine label="Laundry, paid later" value={`${money(pickupPrice(laundryBags, promo).amountCents)} est.`} /></View> : null}
      </Card>
      <Text variant="footnote" className="mt-3">We hold the total on your card. The stores check what they have, and you only pay for what's coming.</Text>
    </View>
  );
  const bar = (
    <View>
      {reason ? <Text variant="body" className="mb-3" accessibilityRole="alert" testID="checkout-reason">{reason}</Text> : null}
      {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="checkout-error">{error}</Text> : null}
      <Button
        title={shown.totalCents === null ? "Place order" : `Place order, ${money(shown.totalCents)}`} priceOrEta loading={busy} testID="checkout-place"
        disabled={blocked || !fresh || fresh.problem !== null} onPress={() => void place()}
      />
    </View>
  );
  return <>{children({ body, bar })}</>;
}
