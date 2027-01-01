import { useCallback, useState } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Card, ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { currentUserId } from "@/lib/live";
import { fetchOrders, orderCents, type Order } from "./data";
import { money } from "./parts";
import { Progress, stepOf } from "./Progress";

type Tab = "in_progress" | "upcoming" | "completed" | "canceled";
export const says = (o: Order): string => {
  if (o.state === "canceled" || o.state === "expired") return "Canceled";
  if (o.state === "placing") return "Finishing your order";
  if (o.state === "placed") return o.offers.some((f) => f.status === "asked") ? "Something's out. Tap to choose" : o.startedAt ? "We're buying it" : "We've got it";
  return o.delivery === "delivered" ? "Delivered" : o.delivery === "on_the_way" ? "On its way" : o.delivery === "problem" ? "There's a problem" : o.delivery === "closed" ? "Closed" : "Bought";
};
const tabOf = (o: Order): Tab => (o.state === "canceled" ? "canceled" : o.delivery === "delivered" || o.delivery === "closed" ? "completed" : "in_progress");
const from = (o: Order) => o.stores.map((s) => s.name).join(", ") || "Same-Day Stores";

function useMine(): Order[] {
  const [orders, setOrders] = useState<Order[]>([]);
  useFocusEffect(useCallback(() => {
    let current = true;
    const look = async () => {
      const uid = await currentUserId();
      const found = uid ? await fetchOrders(uid) : [];
      // What's on screen stays when a refresh fails.
      if (current && found) setOrders(found);
    };
    void look();
    return () => { current = false; };
  }, []));
  return orders;
}
/** Their same-day orders, by the tab they belong on. */
export function useSameDayOrders(): (tab: Tab) => Order[] {
  const orders = useMine();
  return (tab) => orders.filter((o) => tabOf(o) === tab);
}
/** Above the laundry on Orders. Nothing shows until there's one. */
export function SameDayOrders({ list }: { list: readonly Order[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  if (list.length === 0) return null;
  return (
    <>
      <Text variant="title2" accessibilityRole="header" className="mb-3">Same-Day Stores</Text>
      <ListGroup className="mb-6" testID="orders-same-day">
        {list.map((o) => <ListRow key={o.id} testID={`same-day-${o.id}`} title={from(o)} detail={`${says(o)} · ${whenLabel(o.createdAt)}`} value={o.state === "canceled" ? undefined : money(orderCents(o))} trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={() => router.push(`/shop/order/${o.id}`)} />)}
      </ListGroup>
    </>
  );
}
/** One that isn't here yet, on Home, where they'd look first. Nothing without one. */
export function OrderOnHome({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const order = useMine().find((o) => { const at = stepOf(o); return at !== null && at < 3; });
  if (!order) return null;
  return (
    <Pressable onPress={() => router.push(`/shop/order/${order.id}`)} accessibilityRole="button" accessibilityLabel={`${says(order)}, from ${from(order)}`} testID="home-same-day" className="active:opacity-90" style={[{ minHeight: 64 }, style]}>
      <Card elevated>
        <View className="flex-row items-center">
          <View className="flex-1"><Text variant="headline">{says(order)}</Text><Text variant="footnote" className="mt-0.5">{from(order)}</Text></View>
          <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
        </View>
        <View className="-mt-1"><Progress order={order} /></View>
      </Card>
    </Pressable>
  );
}
