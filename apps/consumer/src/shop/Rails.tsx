import { useCallback, useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { ListGroup, Text, useLargeText } from "@rapidual/ui";
import { ProductTile } from "@/components/shop/ProductTile";
import { ProductRow, StoreRow } from "@/components/shop/ShopParts";
import { fetchProductsById, type Product, type ShopStore } from "@/data/shop";
import { fetchShopOrders } from "@/data/shopOrder";
import { currentUserId } from "@/lib/live";
import { boughtBefore } from "@/shop/again";
import { useFavorites } from "@/shop/plus";

/** One row that goes sideways, with the same button as everywhere else. */
export function Rail({ title, products, testID }: { title: string; products: readonly (Product & { kind?: string })[]; testID: string }) {
  const router = useRouter();
  const large = useLargeText();
  if (products.length === 0) return null;
  return (
    <View testID={testID}>
      <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">{title}</Text>
      {large ? (
        <ListGroup>{products.map((p) => <ProductRow key={p.id} id={p.id} name={p.name} priceCents={p.priceCents} imageUrl={p.imageUrl} soldOut={p.stock === 0} onPress={() => router.push(`/shop/product/${p.id}`)} />)}</ListGroup>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {products.map((p) => <ProductTile key={p.id} width={148} item={{ ...p, inStock: p.stock !== 0 }} testID={`${testID}-${p.id}`} addID={`${testID}-add-${p.id}`} />)}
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
  const kindOf = (p: Product) => ({ ...p, kind: stores.find((s) => s.id === p.storeId)?.category });
  const mine = stores.filter((s) => likedStores.includes(s.id));
  return (
    <>
      {mine.length > 0 ? (
        <View testID="shop-favorite-stores">
          <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Your stores</Text>
          <ListGroup>{mine.map((s) => <StoreRow key={s.id} store={s} onPress={() => router.push(`/shop/${s.id}`)} />)}</ListGroup>
        </View>
      ) : null}
      <Rail title="Your favorites" products={liked.filter((p) => likedProducts.includes(p.id)).map(kindOf)} testID="shop-favorites" />
      <Rail title="Buy it again" products={again.map(kindOf)} testID="shop-again" />
    </>
  );
}
