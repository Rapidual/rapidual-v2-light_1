import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { ListGroup, PriceText, Text, useLargeText, useReduceMotion, useTheme } from "@rapidual/ui";
import type { Found } from "@/data/shop";
import { success, tick } from "@/lib/haptics";
import { MAX_EACH, useShopCart } from "@/store/shopCart";
import { ProductPhoto, ProductRow, money } from "./ShopParts";

/** Fewer, how many, more. In a cart, "fewer" at one is a bin, because that's what it does. On a shelf it goes to none. */
export function QtyPill({ qty, most, name, onChange, shelf = false, testID }: { shelf?: boolean; qty: number; most: number; /** "Blue mug" */ name: string; onChange: (next: number) => void; testID: string }) {
  const { colors } = useTheme();
  const end = (by: -1 | 1) => {
    const off = by > 0 ? qty >= most : qty <= 0, bin = !shelf && by < 0 && qty === 1;
    return (
      <Pressable
        onPress={() => { tick(); onChange(qty + by); AccessibilityInfo.announceForAccessibility(qty + by === 0 && !shelf ? `${name} is out of your cart` : `${name}, ${qty + by}`); }} onLongPress={by < 0 && qty > 1 ? () => { tick(); onChange(0); } : undefined} disabled={off} testID={`${testID}-${by < 0 ? "less" : "more"}`}
        accessibilityRole="button" accessibilityState={{ disabled: off }} accessibilityLabel={bin ? `Remove ${name}` : by < 0 ? `One fewer ${name}` : `One more ${name}`} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: off ? 0.35 : 1 }}
      >
        <Ionicons name={bin ? "trash-outline" : by < 0 ? "remove" : "add"} size={bin ? 18 : 20} color={colors.ink} />
      </Pressable>
    );
  };
  return (
    <View className="flex-row items-center self-start rounded-full bg-surface-2" testID={testID}>
      {end(-1)}
      <Text variant="headline" maxFontSizeMultiplier={1.6} style={{ minWidth: 24, textAlign: "center" }} testID={`${testID}-value`}>{qty}</Text>
      {end(1)}
    </View>
  );
}

/** What a tile needs. `stock` is null when the store doesn't count it, or this list doesn't know. */
export type TileItem = Pick<Found, "id" | "storeId" | "name" | "priceCents" | "imageUrl" | "inStock"> & { storeName?: string; stock?: number | null; kind?: string };

/**
 * One tap puts it in the cart, and the same spot then takes one out or adds another.
 * It never leaves the list, so filling a cart is one screen.
 */
export function AddPill({ item, testID }: { item: TileItem; testID: string }) {
  const { colors } = useTheme();
  const qty = useShopCart((s) => s.lines[item.id]?.qty ?? 0);
  const add = useShopCart((s) => s.add);
  const set = useShopCart((s) => s.set);
  const reduce = useReduceMotion();
  const [pop] = useState(() => new Animated.Value(1));
  const was = useRef(qty);
  useEffect(() => {
    if (qty > was.current && !reduce) {
      pop.setValue(0.86);
      Animated.spring(pop, { toValue: 1, friction: 4, tension: 180, useNativeDriver: true }).start();
    }
    was.current = qty;
  }, [qty, pop, reduce]);
  const most = Math.min(MAX_EACH, item.stock ?? MAX_EACH);
  const more = () => {
    if (qty === 0) success(); else tick();
    add({ ...item, stock: item.stock ?? null });
    AccessibilityInfo.announceForAccessibility(`${item.name}. ${qty + 1} in your cart`);
  };
  const fewer = () => { tick(); set(item.id, qty - 1); AccessibilityInfo.announceForAccessibility(qty === 1 ? `${item.name} is out of your cart` : `${item.name}. ${qty - 1} in your cart`); };
  const end = (name: "add" | "remove" | "trash-outline", label: string, off: boolean, onPress: () => void, id: string) => (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} testID={id} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: off ? 0.4 : 1 }}>
      <Ionicons name={name} size={name === "trash-outline" ? 19 : 22} color={qty > 0 ? colors.onPrimary : colors.primary} />
    </Pressable>
  );
  return (
    <Animated.View
      style={{ flexDirection: "row", alignItems: "center", height: 44, borderRadius: 22, backgroundColor: qty > 0 ? colors.primary : colors.surface, borderWidth: 1, borderColor: qty > 0 ? colors.primary : colors.line, transform: [{ scale: pop }] }}
    >
      {qty > 0 ? end(qty === 1 ? "trash-outline" : "remove", qty === 1 ? `Take ${item.name} out of your cart` : `One fewer ${item.name}`, false, fewer, `${testID}-less`) : null}
      {qty > 0 ? <Text variant="headline" maxFontSizeMultiplier={1.4} style={{ color: colors.onPrimary, minWidth: 22, textAlign: "center" }} testID={`${testID}-count`}>{qty}</Text> : null}
      {end("add", qty > 0 ? `Add another ${item.name}. ${qty} in your cart` : `Add ${item.name} to cart`, qty >= most, more, testID)}
    </Animated.View>
  );
}

/** Its picture, its price, and the button. Tapping anywhere else opens it. */
export function ProductTile({ item, testID, addID, width = "48%" }: { item: TileItem; testID: string; addID: string; width?: number | "48%" }) {
  const router = useRouter();
  const { colors } = useTheme();
  const [size, setSize] = useState(typeof width === "number" ? width : 168);
  const few = item.inStock && item.stock != null && item.stock <= 5;
  return (
    <View style={{ width }} onLayout={(e) => setSize(e.nativeEvent.layout.width)}>
      <Pressable
        testID={testID} onPress={() => router.push(`/shop/product/${item.id}`)} accessibilityRole="button" className="active:opacity-80" style={{ minHeight: 44 }}
        accessibilityLabel={[item.name, money(item.priceCents), item.storeName, item.inStock ? (few ? `Only ${item.stock} left` : null) : "Sold out"].filter(Boolean).join(", ")}
      >
        <View style={{ opacity: item.inStock ? 1 : 0.55 }}><ProductPhoto url={item.imageUrl} size={size} kind={item.kind} /></View>
        <PriceText variant="headline" className="mt-2" style={{ color: item.inStock ? colors.ink : colors.ink3 }}>{money(item.priceCents)}</PriceText>
        <Text variant="subhead" numberOfLines={2} className="mt-0.5 text-ink">{item.name}</Text>
        {item.storeName ? <Text variant="footnote" numberOfLines={1} className="mt-0.5">{item.storeName}</Text> : null}
        {!item.inStock ? <Text variant="footnote" className="mt-0.5">Sold out</Text> : few ? <Text variant="footnote" className="mt-0.5" style={{ color: colors.primary, fontWeight: "600" }}>{`Only ${item.stock} left`}</Text> : null}
      </Pressable>
      {item.inStock ? <View style={{ position: "absolute", right: 8, top: size - 52 }}><AddPill item={item} testID={addID} /></View> : null}
    </View>
  );
}

/** Two across. At large text it's a list, because half a phone can't hold those words. */
export function ProductGrid({ items, prefix = "product", addPrefix = "add" }: { items: readonly TileItem[]; prefix?: string; addPrefix?: string }) {
  const router = useRouter();
  const large = useLargeText();
  return large
    ? <ListGroup>{items.map((p) => <ProductRow key={p.id} id={p.id} name={p.name} note={p.storeName} priceCents={p.priceCents} imageUrl={p.imageUrl} soldOut={!p.inStock} onPress={() => router.push(`/shop/product/${p.id}`)} />)}</ListGroup>
    : <View className="flex-row flex-wrap justify-between" style={{ rowGap: 20 }}>{items.map((p) => <ProductTile key={p.id} item={p} testID={`${prefix}-${p.id}`} addID={`${addPrefix}-${p.id}`} />)}</View>;
}
