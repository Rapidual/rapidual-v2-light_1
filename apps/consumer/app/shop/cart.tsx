import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, PriceText, Screen, Stepper, Text, useLargeText } from "@rapidual/ui";
import { storeStatus } from "@rapidual/shared";
import { LoadState } from "@/components/LoadState";
import { ProductPhoto, ShopHeader, money } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { useCheckedCart } from "@/hooks/useShop";
import { oneTrip, type CheckedLine } from "@/lib/shopCart";
import { MAX_EACH, useShopCart } from "@/store/shopCart";

/** Everything they picked, from every store, with today's prices. */
export default function ShopCart() {
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { cart, reload } = useCheckedCart();
  const empty = useShopCart((s) => Object.keys(s.lines).length === 0);
  const remove = useShopCart((s) => s.remove);
  const accept = useShopCart((s) => s.accept);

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
        <LoadState status={cart.status} what="your cart" onRetry={reload} testID="shop-cart" />
      </Screen>
    );
  }
  const { stores, gone, subtotalCents } = cart.data;
  const changed = stores.flatMap((s) => s.lines).filter((l) => l.was !== null);
  const far = !oneTrip(stores.map((s) => s.store));
  return (
    <Screen scroll>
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
        {stores.map(({ store, lines, subtotalCents: sub }) => (
          <Card key={store.id} className="mb-4" testID={`cart-store-${store.id}`}>
            <Pressable onPress={() => router.push(`/shop/${store.id}`)} accessibilityRole="link" accessibilityLabel={store.name} style={{ minHeight: 44 }} className="justify-center">
              <Text variant="headline">{store.name}</Text>
              <Text variant="footnote" className="mt-0.5">{storeStatus(store.hours, store.closedDays).label}</Text>
            </Pressable>
            {lines.map((l) => <Line key={l.product.id} line={l} />)}
            {stores.length > 1 ? <Total label={`From ${store.name}`} cents={sub} className="mt-4 pt-3 border-t border-line" /> : null}
          </Card>
        ))}
        {stores.length > 0 ? (
          <Card testID="cart-total">
            <Total label="Items" cents={subtotalCents} strong />
            <Text variant="body" className="mt-2">You can't order from local stores yet. We'll keep your cart.</Text>
            <Button title="Keep shopping" variant="secondary" className="mt-4" onPress={() => router.replace("/(tabs)/marketplace")} testID="cart-shop" />
          </Card>
        ) : null}
      </View>
    </Screen>
  );
}

function Total({ label, cents, strong = false, className = "" }: { label: string; cents: number; strong?: boolean; className?: string }) {
  return (
    <View className={`flex-row flex-wrap items-baseline justify-between ${className}`} style={{ gap: 4 }}>
      <Text variant={strong ? "headline" : "subhead"}>{label}</Text>
      <PriceText variant={strong ? "title2" : "headline"}>{money(cents)}</PriceText>
    </View>
  );
}

function Line({ line: { product, qty, short } }: { line: CheckedLine }) {
  const set = useShopCart((s) => s.set);
  const router = useRouter();
  const large = useLargeText();
  return (
    <View className="mt-3 pt-3 border-t border-line" testID={`line-${product.id}`}>
      <Pressable onPress={() => router.push(`/shop/product/${product.id}`)} accessibilityRole="button" accessibilityLabel={`${product.name}, ${qty}, ${money(product.priceCents * qty)}`} className="flex-row items-center" style={{ minHeight: 56 }}>
        {large ? null : <View className="mr-3"><ProductPhoto url={product.imageUrl} size={48} /></View>}
        <View className="flex-1">
          <Text variant="body">{product.name}</Text>
          <PriceText variant="headline" className="mt-0.5">{money(product.priceCents * qty)}</PriceText>
        </View>
      </Pressable>
      {short ? <Text variant="subhead" className="mt-1" testID={`short-${product.id}`}>{qty === product.stock ? `They only have ${qty}` : `Up to ${MAX_EACH} each`}</Text> : null}
      <View className={`mt-2 flex-row flex-wrap items-center ${large ? "" : "justify-between"}`} style={{ gap: 8 }}>
        <Stepper value={qty} min={1} max={Math.min(MAX_EACH, product.stock ?? MAX_EACH)} onChange={(n) => set(product.id, n)} label={`How many of ${product.name}`} testID={`qty-${product.id}`} />
        <Button title="Remove" variant="ghost" size="md" onPress={() => set(product.id, 0)} accessibilityLabel={`Remove ${product.name}`} testID={`remove-${product.id}`} />
      </View>
    </View>
  );
}
