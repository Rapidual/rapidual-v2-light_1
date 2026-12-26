import { useCallback, useState } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Card, Text, useTheme } from "@rapidual/ui";
import { fetchShopOrders, type ShopOrder } from "@/data/shopOrder";
import { useStores } from "@/hooks/useShop";
import { currentUserId } from "@/lib/live";
import { ShopProgress, stepOf } from "./ShopProgress";

const SAYS = ["The store is checking your order", "Packed and waiting for a driver", "Your order is on its way"] as const;

/** A store order that isn't here yet, on Home, where they'd look first. Nothing without one. */
export function ShopOnHome({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { stores } = useStores();
  const open = stores.status === "ready" && stores.data.length > 0;
  const [order, setOrder] = useState<ShopOrder | null>(null);
  useFocusEffect(useCallback(() => {
    if (!open) return;
    let current = true;
    void (async () => {
      const uid = await currentUserId();
      const found = uid ? await fetchShopOrders(uid) : [];
      // What's on screen stays when a refresh fails.
      if (current && found) setOrder(found.find((o) => { const at = stepOf(o); return at !== null && at < 3; }) ?? null);
    })();
    return () => { current = false; };
  }, [open]));
  const at = order ? stepOf(order) : null;
  if (!order || at === null || at > 2) return null;
  const from = order.stores.map((s) => s.name).join(", ");
  return (
    <Pressable onPress={() => router.push(`/shop/order/${order.id}`)} accessibilityRole="button" accessibilityLabel={`${SAYS[at]}, from ${from}`} testID="home-shop-order" className="active:opacity-90" style={[{ minHeight: 64 }, style]}>
      <Card elevated>
        <View className="flex-row items-center">
          <View className="flex-1">
            <Text variant="headline">{SAYS[at]}</Text>
            <Text variant="footnote" className="mt-0.5">{from}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
        </View>
        <View className="-mt-1"><ShopProgress order={order} /></View>
      </Card>
    </Pressable>
  );
}
