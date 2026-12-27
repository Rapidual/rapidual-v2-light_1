import { useEffect, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, PriceText, Screen, SwitchRow, Text, useLargeText } from "@rapidual/ui";
import { storeStatus } from "@rapidual/shared";
import { LoadState } from "@/components/LoadState";
import { Checkout } from "@/components/shop/Checkout";
import { PriceLine } from "@/components/OrderRows";
import { QtyPill } from "@/components/shop/ProductTile";
import { ProductPhoto, ShopHeader, money } from "@/components/shop/ShopParts";
import { ComesToday } from "@/shop/ComesToday";
import { useLaundryToo } from "@/shop/laundry";
import { useShopPlus } from "@/shop/plus";
import { cartToday, useToday } from "@/shop/today";
import { useGoBack } from "@/hooks/useGoBack";
import { useCheckedCart } from "@/hooks/useShop";
import { oneTrip, type CheckedLine } from "@/lib/shopCart";
import { MAX_EACH, useShopCart } from "@/store/shopCart";

/** Everything they picked, from every store, with today's prices, and the button that orders it. */
export default function ShopCart() {
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { cart, reload, refresh } = useCheckedCart();
  const empty = useShopCart((s) => Object.keys(s.lines).length === 0);
  const remove = useShopCart((s) => s.remove);
  const accept = useShopCart((s) => s.accept);
  const plus = useShopPlus();
  const today = useToday();
  const large = useLargeText();
  const lineOf = useShopCart((s) => s.lines);

  // Laundry goes with an order. With nothing left to order, it's back to being its own pickup.
  useEffect(() => { if (empty) useLaundryToo.getState().setBags(null); }, [empty]);

  if (empty) {
    return (
      <Screen>
        <ShopHeader title="Cart" onBack={goBack} />
        <EmptyState testID="shop-cart-empty" title="Your cart is empty" action={{ label: "See stores", onPress: () => router.replace("/(tabs)/marketplace"), testID: "shop-cart-stores" }} />
      </Screen>
    );
  }
  if (cart.status !== "ready") {
    return (
      <Screen>
        <ShopHeader title="Cart" onBack={goBack} />
        <LoadState status={cart.status} what="your cart" onRetry={reload} testID="shop-cart" rows={4} />
      </Screen>
    );
  }
  const { stores, gone } = cart.data;
  const changed = stores.flatMap((s) => s.lines).filter((l) => l.was !== null);
  const far = !oneTrip(stores.map((s) => s.store));
  const page = ({ body, bar }: { body: ReactNode; bar: ReactNode }) => (
    <Screen scroll footer={bar} onRefresh={refresh}>
      <ShopHeader title="Cart" onBack={goBack} />
      <View testID="shop-cart-screen">
        {gone.length > 0 ? (
          <Card className="mb-4" testID="cart-gone">
            <Text variant="headline">{gone.length === 1 ? "One thing isn't available anymore" : `${gone.length} things aren't available anymore`}</Text>
            <Text variant="body" className="mt-1">{gone.map((g) => g.name).join(", ")}</Text>
            <Button title={gone.length === 1 ? "Remove it" : "Remove them"} variant="secondary" className="mt-3" onPress={() => remove(gone.map((g) => g.id))} testID="cart-gone-remove" />
          </Card>
        ) : null}
        {changed.length > 0 ? (
          <Card className="mb-4" testID="cart-changed">
            <Text variant="headline">{changed.length === 1 ? "A price changed" : "Some prices changed"}</Text>
            {changed.map((l) => <Text key={l.product.id} variant="body" className="mt-1">{`${l.product.name}: was ${money(l.was ?? 0)}, now ${money(l.product.priceCents)}`}</Text>)}
            <Button title="Got it" variant="secondary" className="mt-3" onPress={() => accept(Object.fromEntries(changed.map((l) => [l.product.id, l.product.priceCents])))} testID="cart-changed-ok" />
          </Card>
        ) : null}
        {far ? (
          <Card className="mb-4" testID="cart-far">
            <Text variant="headline">These stores are too far apart for one trip</Text>
            <Text variant="body" className="mt-1">Pick one to keep. The rest leaves your cart.</Text>
            {stores.map((s) => <Button key={s.store.id} title={`Keep ${s.store.name}`} variant="secondary" className="mt-3" onPress={() => remove(stores.filter((o) => o !== s).flatMap((o) => o.lines.map((l) => l.product.id)))} testID={`cart-keep-${s.store.id}`} />)}
          </Card>
        ) : null}
        {far || gone.length > 0 ? null : <ComesToday by={cartToday(stores.map((s) => s.store.id), today)} className="mb-4" />}
        {stores.map(({ store, lines, subtotalCents: sub }) => (
          <Card key={store.id} className="mb-4" testID={`cart-store-${store.id}`}>
            <Pressable onPress={() => router.push(`/shop/${store.id}`)} accessibilityRole="link" accessibilityLabel={`${store.name}. Add more`} style={{ minHeight: 44 }} className={large ? "" : "flex-row items-center"}>
              <View className={large ? "" : "flex-1"}>
                <Text variant="headline">{store.name}</Text>
                <Text variant="footnote" className="mt-0.5">{storeStatus(store.hours, store.closedDays).label}</Text>
              </View>
              <Text variant="label" className="text-primary">Add more</Text>
            </Pressable>
            {lines.map((l) => <Line key={l.product.id} line={l} plus={plus} kind={store.category} />)}
            {stores.length > 1 ? <View className="mt-4 pt-2 border-t border-line"><PriceLine label={`From ${store.name}`} value={money(sub)} /></View> : null}
          </Card>
        ))}
        {body}
      </View>
    </Screen>
  );
  if (stores.length === 0) return page({ body: null, bar: null });
  return (
    <Checkout items={stores.flatMap((s) => s.lines.map((l) => ({ productId: l.product.id, qty: l.qty, ...(plus && lineOf[l.product.id]?.swap ? { ifOut: "swap" as const } : {}) })))} blocked={far || changed.length > 0 || gone.length > 0}>
      {page}
    </Checkout>
  );
}

function Line({ line: { product, qty, short }, plus, kind }: { line: CheckedLine; plus: boolean; kind: string }) {
  const swap = useShopCart((s) => s.lines[product.id]?.swap === true);
  const setSwap = useShopCart((s) => s.setSwap);
  const set = useShopCart((s) => s.set);
  const router = useRouter();
  const large = useLargeText();
  return (
    <View className="mt-3 pt-3 border-t border-line" testID={`line-${product.id}`}>
      <View className={large ? "" : "flex-row items-center"} style={{ gap: 8 }}>
        <Pressable onPress={() => router.push(`/shop/product/${product.id}`)} accessibilityRole="button" accessibilityLabel={`${product.name}, ${qty}, ${money(product.priceCents * qty)}`} className="flex-1 flex-row items-center" style={{ minHeight: 60 }}>
          {large ? null : <View className="mr-3"><ProductPhoto url={product.imageUrl} size={56} kind={kind} /></View>}
          <View className="flex-1">
            <Text variant="body" numberOfLines={large ? undefined : 2}>{product.name}</Text>
            <PriceText variant="headline" className="mt-0.5">{money(product.priceCents * qty)}</PriceText>
          </View>
        </Pressable>
        <QtyPill qty={qty} most={Math.min(MAX_EACH, product.stock ?? MAX_EACH)} name={product.name} onChange={(n) => set(product.id, n)} testID={`qty-${product.id}`} />
      </View>
      {short ? <Text variant="subhead" className="mt-1" testID={`short-${product.id}`}>{qty === product.stock ? `They only have ${qty}` : `Up to ${MAX_EACH} each`}</Text> : null}
      {plus ? <SwitchRow testID={`swap-${product.id}`} on={swap} label="If it's out, swap it" detail={swap ? "The store picks something similar. You never pay more." : "Off. You get your money back for it."} onPress={() => setSwap(product.id, !swap)} className="mt-1" /> : null}
    </View>
  );
}
