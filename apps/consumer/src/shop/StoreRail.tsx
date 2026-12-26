import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import { StoreMark } from "@/components/shop/ShopParts";
import type { ShopStore } from "@/data/shop";
import { readyStore } from "@/hooks/useShop";

/** Every store, one swipe from the top. The full list, with distance and hours, is further down. */
export function StoreRail({ stores, today }: { stores: readonly ShopStore[]; today: Record<string, string> }) {
  const router = useRouter();
  const { colors } = useTheme();
  // Large text can't fit a name under a small tile, and one store doesn't need a row.
  if (useLargeText() || stores.length < 3) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-5" style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 4 }} testID="store-rail">
      {stores.slice(0, 20).map((s) => {
        const now = today[s.id] ? "Today" : s.openNow ? "Open" : "Closed";
        return (
          <Pressable key={s.id} onPressIn={() => readyStore(s.id)} onPress={() => router.push(`/shop/${s.id}`)} accessibilityRole="button" accessibilityLabel={`${s.name}, ${now === "Today" ? "delivers today" : now}`} testID={`rail-${s.id}`} className="items-center active:opacity-70" style={{ width: 88, minHeight: 64 }}>
            <View style={{ opacity: s.openNow ? 1 : 0.5 }}><StoreMark kind={s.category} size={64} /></View>
            <Text variant="caption" numberOfLines={2} className="mt-2 text-center" style={{ color: colors.ink, fontWeight: "600" }}>{s.name}</Text>
            <Text variant="caption" className="text-center" style={{ color: now === "Closed" ? colors.ink3 : colors.primary }}>{now}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
