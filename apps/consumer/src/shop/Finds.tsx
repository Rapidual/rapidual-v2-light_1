import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Text, useLargeText } from "@rapidual/ui";
import { ProductGrid } from "@/components/shop/ProductTile";
import type { Found, ShopStore } from "@/data/shop";
import { useBooking } from "@/store/booking";
import { fetchFinds } from "./today";

/**
 * Real things on real shelves nearby, right now. One from each store before a second from any.
 * Nothing shows until there are at least four, because two tiles isn't a store.
 */
export function Finds({ stores, today }: { stores: readonly ShopStore[]; today: Record<string, string> }) {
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
      <ProductGrid items={(large ? found : found.slice(0, found.length - (found.length % 2))).map((p) => ({ ...p, kind: stores.find((s) => s.id === p.storeId)?.category }))} prefix="find" addPrefix="find-add" />
    </View>
  );
}
