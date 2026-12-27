import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, EmptyState, PriceText, Screen, Stepper, Text, useLargeText, useTheme } from "@rapidual/ui";
import { storeStatus } from "@rapidual/shared";
import { LoadState } from "@/components/LoadState";
import { ProductPhoto, ShopHeader, money } from "@/components/shop/ShopParts";
import { fetchProducts, type Product, type StorePage } from "@/data/shop";
import { Rail } from "@/shop/Rails";
import { ComesToday } from "@/shop/ComesToday";
import { Heart } from "@/shop/Heart";
import { useToday } from "@/shop/today";
import { useGoBack } from "@/hooks/useGoBack";
import { useProduct } from "@/hooks/useShop";
import { success } from "@/lib/haptics";
import { TakeDown } from "@/partner/TakeDown";
import { MAX_EACH, useShopCart } from "@/store/shopCart";

/** One product. Its price and stock come from the store each time this opens. */
export default function ProductPage() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { colors } = useTheme();
  const { state, reload } = useProduct(id);
  const [problem, setProblem] = useState<string | null>(null);
  const today = useToday();
  const large = useLargeText();

  if (state.status !== "ready") {
    return (
      <Screen>
        <ShopHeader onBack={goBack} />
        {state.status === "missing"
          ? <EmptyState testID="product-missing" title="This isn't for sale anymore" action={{ label: "See all stores", onPress: () => router.replace("/(tabs)/marketplace"), testID: "product-all" }} />
          : <LoadState status={state.status} what="this item" onRetry={reload} testID="product" shape="page" />}
      </Screen>
    );
  }
  const { product, store } = state;
  const status = storeStatus(store.hours, store.closedDays);
  return (
    <Screen scroll footer={large ? undefined : <AddToCart product={product} />}>
      <ShopHeader onBack={goBack}><Heart kind="product" id={product.id} name={product.name} onProblem={setProblem} /></ShopHeader>
      {problem ? <Text variant="footnote" className="text-danger mb-2" accessibilityRole="alert" testID="heart-problem">{problem}</Text> : null}
      <View testID="product-screen">
        <ProductPhoto url={product.imageUrl} size={300} wide kind={store.category} />
        <Text variant="title" accessibilityRole="header" className="mt-5">{product.name}</Text>
        <PriceText variant="title2" className="mt-1">{money(product.priceCents)}</PriceText>
        <Pressable onPress={() => router.push(`/shop/${store.id}`)} accessibilityRole="link" accessibilityLabel={`${store.name}. ${status.label}`} className="mt-3 justify-center" style={{ minHeight: 44 }} testID="product-store">
          <Text variant="headline" className="text-primary">{store.name}</Text>
          <Text variant="footnote" className="mt-0.5">{status.label}</Text>
        </Pressable>
        {product.stock === 0 ? null : <ComesToday by={today[store.id]} className="mt-3" />}
        {large ? <View className="mt-5"><AddToCart product={product} /></View> : null}
        {product.description ? <Text variant="body" className="mt-6" testID="product-about">{product.description}</Text> : null}
        <View className="flex-row mt-6">
          <Ionicons name="information-circle-outline" size={18} color={colors.ink3} style={{ marginTop: 1 }} />
          <Text variant="footnote" className="ml-2 flex-1">{`${store.name} sets the price and what's in stock.`}</Text>
        </View>
        <MoreHere store={store} not={product.id} />
        <TakeDown productId={product.id} storeName={store.name} />
      </View>
    </Screen>
  );
}

/** What else they sell. A failure shows nothing: this page is about the one thing. */
function MoreHere({ store, not }: { store: StorePage; not: string }) {
  const [more, setMore] = useState<Product[]>([]);
  useEffect(() => {
    let current = true;
    void fetchProducts(store.id, 0).then((found) => { if (current && found) setMore(found.filter((p) => p.id !== not && p.stock !== 0).slice(0, 10)); });
    return () => { current = false; };
  }, [store.id, not]);
  return <Rail title={`More from ${store.name}`} products={more.map((p) => ({ ...p, kind: store.category }))} testID="product-more" />;
}

/** Always in reach at the bottom: how many, and the button with what it comes to. */
function AddToCart({ product }: { product: Product }) {
  const router = useRouter();
  const large = useLargeText();
  const add = useShopCart((s) => s.add);
  const has = useShopCart((s) => s.lines[product.id]?.qty ?? 0);
  const [want, setWant] = useState(1);
  const most = Math.min(MAX_EACH, product.stock ?? MAX_EACH);
  const left = most - has;
  if (product.stock === 0) return <Text variant="headline" className="text-center py-3" testID="product-sold-out">Sold out</Text>;
  const inCart = has > 0 ? (
    <Button title={`View cart, ${has} of these in it`} variant="secondary" className="mt-3" onPress={() => router.push("/shop/cart")} testID="product-view-cart" />
  ) : null;
  if (left <= 0) {
    return (
      <View>
        <Text variant="body" className="text-center" testID="product-all-in">{product.stock !== null && product.stock <= has ? `You have all ${has} they have.` : `You can order up to ${MAX_EACH} of one thing.`}</Text>
        {inCart}
      </View>
    );
  }
  const count = Math.min(want, left);
  return (
    <View>
      {product.stock !== null && product.stock <= 5 ? <Text variant="subhead" className="mb-2 text-center" testID="product-left">{`Only ${product.stock} left`}</Text> : null}
      <View className={large ? "" : "flex-row items-center"} style={{ gap: 12 }}>
        <Stepper compact value={count} min={1} max={left} onChange={setWant} label="How many" testID="product-count" />
        <Button
          title={`Add ${count === 1 ? "to cart" : `${count} to cart`}, ${money(product.priceCents * count)}`}
          priceOrEta
          className={large ? "" : "flex-1"}
          onPress={() => { success(); add(product, count); setWant(1); AccessibilityInfo.announceForAccessibility(`Added ${count} to your cart`); }}
          testID="product-add"
        />
      </View>
      {inCart}
    </View>
  );
}
