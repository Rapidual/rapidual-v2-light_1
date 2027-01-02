import { useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useTheme } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { tick } from "@/lib/haptics";
import { lookOf } from "./kinds";

/** Shared by the store portal's screens and the admin's store orders. */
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
        ? <Image source={{ uri: url }} cachePolicy="disk" recyclingKey={url} style={{ width: "100%", height: "100%" }} contentFit={wide ? "contain" : "cover"} transition={150} onError={() => setBroken(url)} testID="product-photo" />
        : <Ionicons name={look?.icon ?? "bag-handle-outline"} size={Math.round(size / 3)} color={tint ?? colors.ink3} />}
    </View>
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
