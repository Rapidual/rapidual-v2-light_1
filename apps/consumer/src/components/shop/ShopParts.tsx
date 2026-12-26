import { useEffect, useState, type ReactNode } from "react";
import { Animated, Pressable, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { PriceText, Text, useBarEnd, useLargeText, useReduceMotion, useTheme } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { CATEGORY, type ShopStore } from "@/data/shop";
import { readyStore } from "@/hooks/useShop";
import { lookOf } from "@/shop/kinds";
import { todayWords } from "@/shop/today";
import { tick } from "@/lib/haptics";
import { shopCartCents, shopCartCount, useShopCart } from "@/store/shopCart";

export const money = (cents: number): string => currency(cents / 100);

/** The store's own picture. Its kind of thing, in that color, when there isn't one or it didn't load. */
export function ProductPhoto({ url, size, wide = false, kind }: { url: string | null; size: number; wide?: boolean; /** The store's category. */ kind?: string }) {
  const { colors, scheme } = useTheme();
  const look = kind ? lookOf(kind) : null;
  const tint = look?.tint[scheme === "dark" ? 1 : 0];
  const [broken, setBroken] = useState<string | null>(null);
  const show = url && broken !== url;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: wide ? "100%" : size, height: size, borderRadius: wide ? 18 : 12, overflow: "hidden", backgroundColor: !show && tint ? `${tint}1F` : colors.surface2, alignItems: "center", justifyContent: "center" }}
    >
      {show
        ? <Image source={{ uri: url }} style={{ width: "100%", height: "100%" }} contentFit={wide ? "contain" : "cover"} transition={150} onError={() => setBroken(url)} testID="product-photo" />
        : <Ionicons name={look?.icon ?? "bag-handle-outline"} size={Math.round(size / 3)} color={tint ?? colors.ink3} />}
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

/** A store's kind, where its picture would be. Never a logo. */
export function StoreMark({ kind, size = 52 }: { kind: string; size?: number }) {
  const { scheme } = useTheme();
  const look = lookOf(kind), tint = look.tint[scheme === "dark" ? 1 : 0];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size / 3.4, alignItems: "center", justifyContent: "center", backgroundColor: `${tint}1F` }}>
      <Ionicons name={look.icon} size={Math.round(size * 0.46)} color={tint} />
    </View>
  );
}

export function StoreRow({ store, today, onPress }: { store: ShopStore; /** The last moment it can take an order that comes today. */ today?: string; onPress: () => void }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const where = [CATEGORY[store.category] ?? CATEGORY.other, store.city, store.miles === null ? null : `${store.miles < 0.1 ? "0.1" : store.miles.toFixed(1)} mi`].filter(Boolean).join(" · ");
  const now = today ? todayWords(today) : store.openNow ? "Open now" : "Closed";
  return (
    <Pressable onPressIn={() => readyStore(store.id)} onPress={onPress} testID={`local-${store.id}`} accessible accessibilityRole="button" accessibilityLabel={`${store.name}, ${now}, ${where.replaceAll(" · ", ", ")}`} className="flex-row items-center px-4 py-3 active:bg-surface-2" style={{ minHeight: 76 }}>
      {large ? null : <View className="mr-3" style={{ opacity: store.openNow ? 1 : 0.55 }}><StoreMark kind={store.category} /></View>}
      <View className="flex-1">
        <Text variant="headline">{store.name}</Text>
        <Text variant="footnote" className="mt-0.5">{where}</Text>
        <View className="flex-row items-center mt-0.5">
          {today && !large ? <Ionicons name="flash" size={13} color={colors.primary} style={{ marginRight: 3 }} /> : null}
          <Text variant="footnote" style={{ color: store.openNow ? colors.primary : colors.ink3, fontWeight: "600", flexShrink: 1 }}>{now}</Text>
        </View>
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

/** Sits at the bottom while there's something in the cart: how many, and what they come to so far. */
export function CartBar({ inTabs = false }: { inTabs?: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const count = useShopCart(shopCartCount);
  const cents = useShopCart(shopCartCents);
  const end = useBarEnd();
  const reduce = useReduceMotion();
  const [rise] = useState(() => new Animated.Value(count > 0 ? 1 : 0));
  const shown = count > 0;
  useEffect(() => {
    if (!shown || reduce) { rise.setValue(shown ? 1 : 0); return; }
    Animated.spring(rise, { toValue: 1, friction: 9, tension: 90, useNativeDriver: true }).start();
  }, [shown, reduce, rise]);
  if (!shown) return null;
  return (
    <Animated.View style={{ position: "absolute", left: 20, right: 20, bottom: inTabs ? 16 : end, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }] }}>
      <Pressable
        onPress={() => { tick(); router.push("/shop/cart"); }} testID="shop-cart-bar" accessibilityRole="button" accessibilityLabel={`View cart, ${count} ${count === 1 ? "item" : "items"}, ${money(cents)}`}
        className="flex-row items-center px-3 active:opacity-90" style={{ minHeight: 56, borderRadius: 28, backgroundColor: colors.primary, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}
      >
        <View className="items-center justify-center" style={{ minWidth: 32, height: 32, borderRadius: 16, paddingHorizontal: 8, backgroundColor: colors.onPrimary }}>
          <Text variant="label" maxFontSizeMultiplier={1.4} style={{ color: colors.primary }}>{count}</Text>
        </View>
        <Text variant="headline" maxFontSizeMultiplier={1.6} className="flex-1 mx-3" style={{ color: colors.onPrimary }}>View cart</Text>
        <PriceText variant="headline" className="mr-2" style={{ color: colors.onPrimary }}>{money(cents)}</PriceText>
      </Pressable>
    </Animated.View>
  );
}
export const CART_BAR_SPACE = 76;
