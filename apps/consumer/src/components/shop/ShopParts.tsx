import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Button, PriceText, Text, useBarEnd, useLargeText, useTheme } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { CATEGORY, type ShopStore } from "@/data/shop";
import { readyStore } from "@/hooks/useShop";
import { todayWords } from "@/shop/today";
import { shopCartCount, useShopCart } from "@/store/shopCart";

export const money = (cents: number): string => currency(cents / 100);

/** The store's own picture. A plain bag when there isn't one, or it didn't load. */
export function ProductPhoto({ url, size, wide = false }: { url: string | null; size: number; wide?: boolean }) {
  const { colors } = useTheme();
  const [broken, setBroken] = useState<string | null>(null);
  const show = url && broken !== url;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: wide ? "100%" : size, height: size, borderRadius: wide ? 18 : 12, overflow: "hidden", backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" }}
    >
      {show
        ? <Image source={{ uri: url }} style={{ width: "100%", height: "100%" }} contentFit={wide ? "contain" : "cover"} transition={150} onError={() => setBroken(url)} testID="product-photo" />
        : <Ionicons name="bag-handle-outline" size={Math.round(size / 3)} color={colors.ink3} />}
    </View>
  );
}

export function ProductRow({ id, name, priceCents, imageUrl, soldOut, note, onPress }: {
  id: string; name: string; priceCents: number; imageUrl: string | null; soldOut: boolean;
  /** The store's name, in results from every store. */
  note?: string;
  onPress: () => void;
}) {
  const large = useLargeText();
  const { colors } = useTheme();
  const price = money(priceCents);
  return (
    <Pressable
      onPress={onPress}
      testID={`product-${id}`}
      accessible
      accessibilityRole="button"
      accessibilityLabel={[name, note, price, soldOut ? "Sold out" : null].filter(Boolean).join(", ")}
      className="flex-row items-center px-4 py-3 active:bg-surface-2"
      style={{ minHeight: 80 }}
    >
      {large ? null : <View className="mr-3"><ProductPhoto url={imageUrl} size={56} /></View>}
      <View className="flex-1">
        <Text variant="body">{name}</Text>
        {note ? <Text variant="footnote" className="mt-0.5">{note}</Text> : null}
        <PriceText variant="headline" className="mt-1" style={{ color: soldOut ? colors.ink3 : colors.ink }}>{soldOut ? `${price}. Sold out` : price}</PriceText>
      </View>
      {large ? null : <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
    </Pressable>
  );
}

export function StoreRow({ store, today, onPress }: { store: ShopStore; /** The last moment it can take an order that comes today. */ today?: string; onPress: () => void }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const where = [CATEGORY[store.category] ?? CATEGORY.other, store.city, store.miles === null ? null : `${store.miles < 0.1 ? "0.1" : store.miles.toFixed(1)} mi`].filter(Boolean).join(" · ");
  const now = today ? todayWords(today) : store.openNow ? "Open now" : "Closed";
  return (
    <Pressable onPressIn={() => readyStore(store.id)} onPress={onPress} testID={`local-${store.id}`} accessible accessibilityRole="button" accessibilityLabel={`${store.name}, ${now}, ${where.replaceAll(" · ", ", ")}`} className="flex-row items-center px-4 py-3 active:bg-surface-2" style={{ minHeight: 64 }}>
      <View className="flex-1">
        <Text variant="headline">{store.name}</Text>
        <Text variant="footnote" className="mt-0.5">{where}</Text>
        <Text variant="footnote" className="mt-0.5" style={{ color: store.openNow ? colors.primary : colors.ink3, fontWeight: "600" }}>{now}</Text>
      </View>
      {large ? null : <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
    </Pressable>
  );
}

export function ShopHeader({ title, onBack, children }: { title?: string; onBack: () => void; children?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center pt-2 mb-3">
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="-ml-2 mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
        <Ionicons name="chevron-back" size={26} color={colors.ink} />
      </Pressable>
      {title ? <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>{title}</Text> : null}
      {children}
    </View>
  );
}

/** Sits at the bottom while there's something in the cart. */
export function CartBar({ inTabs = false }: { inTabs?: boolean }) {
  const router = useRouter();
  const count = useShopCart(shopCartCount);
  const end = useBarEnd();
  if (count === 0) return null;
  return (
    <View className="absolute left-5 right-5" style={{ bottom: inTabs ? 16 : end }}>
      <Button title={`View cart, ${count} ${count === 1 ? "item" : "items"}`} onPress={() => router.push("/shop/cart")} testID="shop-cart-bar" />
    </View>
  );
}
export const CART_BAR_SPACE = 76;
