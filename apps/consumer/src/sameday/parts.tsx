import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Pressable, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { PriceText, Text, useBarEnd, useLargeText, useReduceMotion, useTheme } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { success, tick } from "@/lib/haptics";
import type { Chain, Item } from "./data";
import { cartCents, cartChains, cartCount, useCart } from "./cart";
import { useShop } from "./useSameDay";
import { hoursWords } from "./words";

export const money = (cents: number): string => currency(cents / 100);
/** "$5.99", and "$4" for a round one. */
export const short = (cents: number): string => money(cents).replace(/\.00$/, "");
export const NOT_AFFILIATED = "Independent delivery service";
/** Costco's shelf is not the warehouse price, and a shopper does not need a membership. */
export const COSTCO_NOTE = "Prices may be higher than in the warehouse. No membership is needed.";

/** The retailer's logo on white, since that's what logos are drawn for. With no logo, its name fills the tile in our own type and color. */
export function Logo({ name, url, width, height, radius = 14, testID }: { name: string; url: string | null; width: number | "100%"; height: number; radius?: number; testID?: string }) {
  const { colors, scheme } = useTheme();
  const [ready, setReady] = useState<string | null>(null);
  const shown = url !== null && ready === url, big = height >= 90;
  return (
    <View testID={testID} accessible accessibilityRole="image" accessibilityLabel={name} style={{ width, height, borderRadius: radius, overflow: "hidden", alignItems: "center", justifyContent: "center", paddingHorizontal: big ? 14 : 8, backgroundColor: url ? "#FFFFFF" : colors.primary, borderWidth: scheme === "dark" || !url ? 0 : 1, borderColor: colors.line }}>
      {shown ? null : <Text variant={big ? "title2" : height > 56 ? "subhead" : "caption"} maxFontSizeMultiplier={big ? 1.8 : 1} numberOfLines={big ? 3 : 2} adjustsFontSizeToFit minimumFontScale={0.6} style={{ textAlign: "center", fontWeight: "700", color: url ? "#101828" : colors.onPrimary }}>{name}</Text>}
      {url ? <Image source={{ uri: url }} cachePolicy="disk" contentFit="contain" onLoad={() => setReady(url)} onError={() => setReady(null)} style={{ position: "absolute", top: Math.round(height * 0.12), bottom: Math.round(height * 0.12), left: 8, right: 8 }} testID="retailer-logo" /> : null}
    </View>
  );
}
/** Who it's from, at the top of their things: the logo with its name, or the name on its own. */
export function StoreName({ name, url }: { name: string; url: string | null }) {
  return (
    <View className="flex-row items-center" style={{ gap: 10, flexShrink: 1, minHeight: 44 }}>
      {url ? <Logo name={name} url={url} width={64} height={44} radius={10} /> : null}
      <Text variant="headline" style={{ flexShrink: 1 }}>{name}</Text>
    </View>
  );
}

/** The real product photo. One that doesn't load is asked for again, and the space is never a broken picture. */
export function Photo({ url, size, radius = 14 }: { url: string | null; size: number; radius?: number }) {
  const { colors } = useTheme();
  const [tries, setTries] = useState(0);
  const again = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (again.current) clearTimeout(again.current); }, []);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: radius, overflow: "hidden", backgroundColor: url ? "#FFFFFF" : colors.surface2 }}>
      {url ? <Image key={tries} source={{ uri: url }} cachePolicy="disk" recyclingKey={url} contentFit="contain" transition={120} style={{ width: "100%", height: "100%" }} testID="item-photo" onError={() => { if (tries < 3) again.current = setTimeout(() => setTries((n) => n + 1), 1500 * (tries + 1)); }} /> : null}
    </View>
  );
}

/** Hours on the shelf, so a closed shop doesn't look ready to buy. */
export function ClosedNote() {
  const { shop } = useShop();
  if (shop.status !== "ready" || !shop.data || shop.data.open) return null;
  return <Text variant="body" className="mt-3" accessibilityRole="alert" testID="shop-closed">{hoursWords(shop.data)}. We'll keep your cart.</Text>;
}

/** One tap puts it in the cart, and the same spot then takes one out or adds another. */
export function AddPill({ item, testID, plain = false }: { item: Item; testID: string; /** On a plain background, not over a photo. */ plain?: boolean }) {
  const { colors } = useTheme();
  const { shop } = useShop();
  const qty = useCart((s) => s.lines[item.id]?.qty ?? 0), set = useCart((s) => s.set);
  const closed = shop.status === "ready" && shop.data !== null && !shop.data.open;
  const to = (n: number) => {
    if (n > qty && closed) {
      AccessibilityInfo.announceForAccessibility(shop.data ? hoursWords(shop.data) : "Orders aren't open right now.");
      return;
    }
    if (n > qty && qty === 0) {
      const chains = cartChains(useCart.getState()), most = shop.status === "ready" && shop.data ? shop.data.maxRetailers : 2;
      if (!chains.includes(item.chainId) && chains.length >= most) {
        AccessibilityInfo.announceForAccessibility(most > 1 ? `One trip can be from ${most} stores at most. Take one out.` : "One trip is one store. Take the others out.");
        return;
      }
    }
    if (n > 0 && qty === 0) success(); else tick();
    set(item, n);
    AccessibilityInfo.announceForAccessibility(n === 0 ? `${item.name} is out of your cart` : `${item.name}. ${n} in your cart`);
  };
  const on = qty > 0;
  const end = (icon: "add" | "remove" | "trash-outline", label: string, next: number, off: boolean, id: string) => (
    <Pressable onPress={() => to(next)} disabled={off} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} testID={id} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: off ? 0.4 : 1 }}>
      <Ionicons name={icon} size={icon === "trash-outline" ? 19 : 22} color={on ? colors.onPrimary : colors.primary} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", height: 44, borderRadius: 22, backgroundColor: on ? colors.primary : plain ? colors.surface2 : colors.surface, borderWidth: 1, borderColor: on ? colors.primary : colors.line }}>
      {on ? end(qty === 1 ? "trash-outline" : "remove", qty === 1 ? `Take ${item.name} out of your cart` : `One fewer ${item.name}`, qty - 1, false, `${testID}-less`) : null}
      {on ? <Text variant="headline" maxFontSizeMultiplier={1.4} style={{ color: colors.onPrimary, minWidth: 22, textAlign: "center" }} testID={`${testID}-count`}>{qty}</Text> : null}
      {end("add", on ? `Add another ${item.name}. ${qty} in your cart` : `Add ${item.name} to cart`, qty + 1, qty >= item.maxQty || closed, testID)}
    </View>
  );
}

export function ItemTile({ item, store, width = "48%", still = false }: { /** To look at, not to buy: the admin's preview. */ still?: boolean; item: Item; /** Its retailer, in a list of several. */ store?: string; width?: number | "48%" }) {
  const router = useRouter();
  const [size, setSize] = useState(typeof width === "number" ? width : 168);
  return (
    <View style={{ width }} onLayout={(e) => setSize(e.nativeEvent.layout.width)}>
      <Pressable testID={`item-${item.id}`} disabled={still} onPress={() => router.push(`/shop/item/${item.id}`)} accessibilityRole={still ? "text" : "button"} className="active:opacity-80" accessibilityLabel={[item.name, item.detail, money(item.priceCents), store].filter(Boolean).join(", ")}>
        <Photo url={item.image} size={size} />
        <PriceText variant="headline" className="mt-2">{money(item.priceCents)}</PriceText>
        <Text variant="subhead" numberOfLines={2} className="mt-0.5 text-ink">{item.name}</Text>
        {item.detail || store ? <Text variant="footnote" numberOfLines={1} className="mt-0.5">{store ?? item.detail}</Text> : null}
      </Pressable>
      {still ? null : <View style={{ position: "absolute", right: 8, top: size - 52 }}><AddPill item={item} testID={`add-${item.id}`} /></View>}
    </View>
  );
}

const A_FEW = 24;
/**
 * A long shelf, a few rows at a time. A store can carry 500 things, and drawing them all took seconds and again on every letter typed.
 * `of` is what's being looked for. When it changes, it starts from the top.
 */
export function useAFew<T>(all: readonly T[], of: string): { few: readonly T[]; more: () => void } {
  const [upTo, setUpTo] = useState({ of, count: A_FEW });
  const count = upTo.of === of ? upTo.count : A_FEW;
  return { few: count >= all.length ? all : all.slice(0, count), more: () => { if (count < all.length) setUpTo({ of, count: count + A_FEW }); } };
}

/** Two across. At large text, one to a row, with room for the words. */
export function ItemGrid({ items, stores }: { items: readonly Item[]; stores?: readonly Chain[] }) {
  const router = useRouter();
  const large = useLargeText();
  const storeOf = (i: Item) => stores?.find((c) => c.id === i.chainId)?.name;
  if (!large) return <View className="flex-row flex-wrap justify-between" style={{ rowGap: 22 }}>{items.map((i) => <ItemTile key={i.id} item={i} store={storeOf(i)} />)}</View>;
  return (
    <View style={{ rowGap: 20 }}>
      {items.map((i) => (
        <View key={i.id} className="border-b border-line pb-4">
          <Pressable testID={`item-${i.id}`} onPress={() => router.push(`/shop/item/${i.id}`)} accessibilityRole="button" accessibilityLabel={[i.name, i.detail, money(i.priceCents), storeOf(i)].filter(Boolean).join(", ")}>
            <Photo url={i.image} size={120} />
            <Text variant="headline" className="mt-2">{i.name}</Text>
            <Text variant="body" className="mt-0.5">{[money(i.priceCents), storeOf(i) ?? i.detail].filter(Boolean).join(" · ")}</Text>
          </Pressable>
          <View className="mt-2"><AddPill item={i} testID={`add-${i.id}`} plain /></View>
        </View>
      ))}
    </View>
  );
}

export function Header({ title, onBack, children }: { title?: string; onBack: () => void; children?: ReactNode }) {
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

export const CART_BAR_SPACE = 76;
/** Sits at the bottom while there's something in the cart: how many, and what they come to so far. */
export function CartBar({ inTabs = false }: { inTabs?: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const count = useCart(cartCount), cents = useCart(cartCents);
  const end = useBarEnd(), reduce = useReduceMotion();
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
        onPress={() => { tick(); router.push("/shop/cart"); }} testID="cart-bar" accessibilityRole="button" accessibilityLabel={`View cart, ${count} ${count === 1 ? "item" : "items"}, ${money(cents)}`}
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

/** On every page that shows a retailer. */
export function Disclosure({ className = "mt-8" }: { className?: string }) {
  return <Text variant="footnote" className={className} testID="not-affiliated">{NOT_AFFILIATED}</Text>;
}
export function CostcoNote({ className = "mt-3" }: { className?: string }) {
  return <Text variant="footnote" className={className} testID="costco-note">{COSTCO_NOTE}</Text>;
}
