import { useCallback, useState } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { ListGroup, PriceText, Text, useLargeText, useTheme } from "@rapidual/ui";
import { ProductPhoto, ProductRow, money } from "@/components/shop/ShopParts";
import type { Found, ShopStore } from "@/data/shop";
import { success } from "@/lib/haptics";
import { MAX_EACH, useShopCart } from "@/store/shopCart";
import { useBooking } from "@/store/booking";
import { fetchFinds } from "./today";

/**
 * Real things on real shelves nearby, right now. One from each store before a second from any.
 * Nothing shows until there are at least four, because two tiles isn't a store.
 */
export function Finds({ stores, today }: { stores: readonly ShopStore[]; today: Record<string, string> }) {
  const router = useRouter();
  const large = useLargeText();
  const home = useBooking((s) => s.addresses.find((a) => a.id === s.addressId));
  const lat = home?.lat, lng = home?.lng;
  const [found, setFound] = useState<Found[]>([]);
  useFocusEffect(useCallback(() => {
    let current = true;
    void fetchFinds(typeof lat === "number" && typeof lng === "number" ? { lat, lng } : null).then((list) => { if (current && list) setFound(list); });
    return () => { current = false; };
  }, [lat, lng]));
  if (stores.length === 0 || found.length < 4) return null;
  const comesToday = found.some((f) => today[f.storeId]);
  return (
    <View testID="shop-finds">
      <Text variant="title2" accessibilityRole="header" className="mt-6">{comesToday ? "At your door today" : "On the shelf near you"}</Text>
      <Text variant="subhead" className="mt-0.5 mb-3">In stock now, from stores down the street</Text>
      {large
        ? <ListGroup>{found.map((p) => <ProductRow key={p.id} id={p.id} name={p.name} note={p.storeName} priceCents={p.priceCents} imageUrl={p.imageUrl} soldOut={false} onPress={() => router.push(`/shop/product/${p.id}`)} />)}</ListGroup>
        : <View className="flex-row flex-wrap justify-between" style={{ rowGap: 20 }}>{found.slice(0, found.length - (found.length % 2)).map((p) => <Tile key={p.id} item={p} onOpen={() => router.push(`/shop/product/${p.id}`)} />)}</View>}
    </View>
  );
}

function Tile({ item, onOpen }: { item: Found; onOpen: () => void }) {
  const { colors } = useTheme();
  const qty = useShopCart((s) => s.lines[item.id]?.qty ?? 0);
  const add = useShopCart((s) => s.add);
  const [size, setSize] = useState(168);
  return (
    <View style={{ width: "48%" }} onLayout={(e) => setSize(e.nativeEvent.layout.width)} testID={`find-${item.id}`}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${item.name}, ${money(item.priceCents)}, ${item.storeName}`} className="active:opacity-80" style={{ minHeight: 44 }}>
        <ProductPhoto url={item.imageUrl} size={size} />
        <Text variant="subhead" numberOfLines={2} className="mt-2 text-ink" style={{ minHeight: 40 }}>{item.name}</Text>
        <PriceText variant="headline" className="mt-0.5">{money(item.priceCents)}</PriceText>
        <Text variant="footnote" numberOfLines={1} className="mt-0.5">{item.storeName}</Text>
      </Pressable>
      <Pressable
        testID={`find-add-${item.id}`}
        disabled={qty >= MAX_EACH}
        onPress={() => { success(); add({ ...item, stock: null }); AccessibilityInfo.announceForAccessibility(`Added ${item.name}. ${qty + 1} in your cart`); }}
        accessibilityRole="button"
        accessibilityLabel={qty > 0 ? `Add another ${item.name}. ${qty} in your cart` : `Add ${item.name} to cart`}
        style={{ position: "absolute", right: 8, top: size - 52, minWidth: 44, height: 44, borderRadius: 22, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", backgroundColor: qty > 0 ? colors.primary : colors.surface, borderWidth: 1, borderColor: qty > 0 ? colors.primary : colors.line }}
      >
        {qty > 0 ? <Text variant="label" style={{ color: colors.onPrimary }}>{qty}</Text> : <Ionicons name="add" size={24} color={colors.primary} />}
      </Pressable>
    </View>
  );
}
