import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { ListGroup, PriceText, Text, useLargeText } from "@rapidual/ui";
import { ProductPhoto, ProductRow, StoreRow, money } from "@/components/shop/ShopParts";
import { fetchProductsById, type Product, type ShopStore } from "@/data/shop";
import { fetchShopOrders } from "@/data/shopOrder";
import { currentUserId } from "@/lib/live";
import { boughtBefore } from "@/shop/again";
import { useFavorites } from "@/shop/plus";

function Rail({ title, products, testID }: { title: string; products: readonly Product[]; testID: string }) {
  const router = useRouter();
  const large = useLargeText();
  if (products.length === 0) return null;
  const open = (p: Product) => router.push(`/shop/product/${p.id}`);
  return (
    <View testID={testID}>
      <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">{title}</Text>
      {large ? (
        <ListGroup>{products.map((p) => <ProductRow key={p.id} id={p.id} name={p.name} priceCents={p.priceCents} imageUrl={p.imageUrl} soldOut={p.stock === 0} onPress={() => open(p)} />)}</ListGroup>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {products.map((p) => (
            <Pressable key={p.id} onPress={() => open(p)} accessibilityRole="button" accessibilityLabel={`${p.name}, ${money(p.priceCents)}${p.stock === 0 ? ", sold out" : ""}`} testID={`${testID}-${p.id}`} style={{ width: 132 }} className="active:opacity-80">
              <ProductPhoto url={p.imageUrl} size={132} />
              <Text variant="subhead" numberOfLines={2} className="mt-2 text-ink">{p.name}</Text>
              <PriceText variant="footnote" className="mt-0.5">{p.stock === 0 ? "Sold out" : money(p.priceCents)}</PriceText>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** Favorites first, then what they've had before. A failure shows nothing: the rest of Shop still works. */
export function ShopRails({ stores }: { stores: readonly ShopStore[] }) {
  const router = useRouter();
  const likedStores = useFavorites((s) => s.stores), likedProducts = useFavorites((s) => s.products);
  const [liked, setLiked] = useState<Product[]>([]);
  const [again, setAgain] = useState<Product[]>([]);
  useFocusEffect(useCallback(() => {
    let current = true;
    void useFavorites.getState().load();
    void (async () => {
      const uid = await currentUserId();
      const orders = uid ? await fetchShopOrders(uid) : [];
      const found = orders ? await boughtBefore(orders) : undefined;
      if (current && found) setAgain(found);
    })();
    return () => { current = false; };
  }, []));
  const key = likedProducts.join();
  useEffect(() => {
    let current = true;
    const ids = key ? key.split(",") : [];
    void fetchProductsById(ids).then((found) => { if (current && found) setLiked([...found].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))); });
    return () => { current = false; };
  }, [key]);
  const mine = stores.filter((s) => likedStores.includes(s.id));
  return (
    <>
      {mine.length > 0 ? (
        <View testID="shop-favorite-stores">
          <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Your stores</Text>
          <ListGroup>{mine.map((s) => <StoreRow key={s.id} store={s} onPress={() => router.push(`/shop/${s.id}`)} />)}</ListGroup>
        </View>
      ) : null}
      <Rail title="Your favorites" products={liked.filter((p) => likedProducts.includes(p.id))} testID="shop-favorites" />
      <Rail title="Buy it again" products={again} testID="shop-again" />
    </>
  );
}
