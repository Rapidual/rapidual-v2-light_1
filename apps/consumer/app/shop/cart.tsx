import { type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, PriceText, Screen, Text, useLargeText } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { Checkout } from "@/sameday/Checkout";
import { useCart } from "@/sameday/cart";
import { AddPill, CostcoNote, Disclosure, Header, Photo, StoreName, money } from "@/sameday/parts";
import { useCheckedCart, useShop, type CheckedLine } from "@/sameday/useSameDay";

/** Everything they picked, at today's prices, and the button that orders it. */
export default function CartPage() {
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { shop } = useShop();
  const { state, retry, refresh } = useCheckedCart();
  const empty = useCart((s) => Object.keys(s.lines).length === 0);
  if (empty) return <Screen><Header title="Cart" onBack={goBack} /><EmptyState testID="cart-empty" title="Your cart is empty" action={{ label: "See stores", onPress: () => router.replace("/(tabs)/marketplace") }} /></Screen>;
  if (state.status !== "ready") return <Screen><Header title="Cart" onBack={goBack} /><LoadState status={state.status} what="your cart" onRetry={retry} testID="cart" rows={4} /></Screen>;
  const { lines, gone, over } = state.data, changed = lines.filter((l) => l.was !== null);
  const chains = shop.status === "ready" ? shop.data?.chains ?? [] : [];
  const page = ({ body, bar }: { body: ReactNode; bar: ReactNode }) => (
    <Screen scroll footer={bar} onRefresh={refresh}>
      <Header title="Cart" onBack={goBack} />
      <View testID="cart-screen">
        {gone.length > 0 ? (
          <Card className="mb-4" testID="cart-gone">
            <Text variant="headline">{gone.length === 1 ? "One thing isn't available anymore" : `${gone.length} things aren't available anymore`}</Text>
            <Text variant="body" className="mt-1">{gone.map((g) => g.name).join(", ")}</Text>
            <Button title={gone.length === 1 ? "Remove it" : "Remove them"} variant="secondary" className="mt-3" onPress={() => useCart.getState().remove(gone.map((g) => g.id))} testID="cart-gone-remove" />
          </Card>
        ) : null}
        {over.length > 0 ? (
          <Card className="mb-4" testID="cart-over">
            <Text variant="headline">{over.length === 1 ? "That's more than we can buy at once" : "Some of these are more than we can buy at once"}</Text>
            {over.map((o) => <Text key={o.id} variant="body" className="mt-1">{`${o.name}: ${o.maxQty} at most`}</Text>)}
            <Button title="Use that many" variant="secondary" className="mt-3" onPress={() => { for (const o of over) { const line = useCart.getState().lines[o.id]; if (line) useCart.getState().set({ id: o.id, chainId: line.chainId, name: line.name, priceCents: line.seenCents, maxQty: o.maxQty }, o.maxQty); } }} testID="cart-over-ok" />
          </Card>
        ) : null}
        {changed.length > 0 ? (
          <Card className="mb-4" testID="cart-changed">
            <Text variant="headline">{changed.length === 1 ? "A price changed" : "Some prices changed"}</Text>
            {changed.map((l) => <Text key={l.item.id} variant="body" className="mt-1">{`${l.item.name}: was ${money(l.was ?? 0)}, now ${money(l.item.priceCents)}`}</Text>)}
            <Button title="Got it" variant="secondary" className="mt-3" onPress={() => useCart.getState().accept(Object.fromEntries(changed.map((l) => [l.item.id, l.item.priceCents])))} testID="cart-changed-ok" />
          </Card>
        ) : null}
        {[...new Set(lines.map((l) => l.item.chainId))].map((id) => {
          const chain = chains.find((c) => c.id === id), name = chain?.name ?? "This store";
          return (
            <Card key={id} className="mb-4" testID={`cart-store-${id}`}>
              <Pressable onPress={() => router.push(`/shop/${id}`)} accessibilityRole="link" accessibilityLabel={`${name}. Add more`} className="flex-row flex-wrap items-center justify-between" style={{ minHeight: 44, gap: 8 }}>
                <StoreName name={name} url={chain?.logo ?? null} />
                <Text variant="label" className="text-primary">Add more</Text>
              </Pressable>
              {lines.filter((l) => l.item.chainId === id).map((l) => <Line key={l.item.id} line={l} />)}
            </Card>
          );
        })}
        {body}
        {lines.some((l) => l.item.chainId === "costco") ? <CostcoNote className="mt-4" /> : null}
        <Disclosure />
      </View>
    </Screen>
  );
  if (lines.length === 0) return page({ body: null, bar: null });
  return <Checkout items={lines.map((l) => ({ itemId: l.item.id, qty: l.qty }))} blocked={gone.length > 0 || changed.length > 0 || over.length > 0}>{page}</Checkout>;
}

function Line({ line: { item, qty } }: { line: CheckedLine }) {
  const router = useRouter();
  const large = useLargeText();
  return (
    <View className={`mt-3 pt-3 border-t border-line ${large ? "" : "flex-row items-center"}`} style={{ gap: 10 }} testID={`line-${item.id}`}>
      <Pressable onPress={() => router.push(`/shop/item/${item.id}`)} accessibilityRole="button" accessibilityLabel={`${item.name}, ${qty}, ${money(item.priceCents * qty)}`} className={large ? "" : "flex-1 flex-row items-center"} style={{ minHeight: 60, gap: 12 }}>
        <Photo url={item.image} size={64} radius={12} />
        <View style={{ flexShrink: 1 }}>
          <Text variant="body" numberOfLines={large ? undefined : 2}>{item.name}</Text>
          <PriceText variant="headline" className="mt-0.5">{money(item.priceCents * qty)}</PriceText>
        </View>
      </Pressable>
      <AddPill item={item} testID={`qty-${item.id}`} plain />
    </View>
  );
}
