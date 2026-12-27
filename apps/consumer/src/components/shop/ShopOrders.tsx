import { useCallback, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Button, ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { fetchShopOrders, orderTotalCents, type ShopOrder } from "@/data/shopOrder";
import { currentUserId } from "@/lib/live";
import { success } from "@/lib/haptics";
import { orderAgain } from "@/shop/again";
import { useShopPlus } from "@/shop/plus";
import { money } from "./ShopParts";

const SAYS: Record<ShopOrder["state"], string> = { placing: "Finishing your order", placed: "The stores are checking", confirmed: "Confirmed", canceled: "Canceled", expired: "Canceled" };
const DELIVERY: Record<NonNullable<ShopOrder["delivery"]>, string> = { waiting: "Confirmed", on_the_way: "On its way", delivered: "Delivered", problem: "There's a problem", closed: "Closed" };
const says = (o: ShopOrder) => (o.state === "confirmed" && o.delivery ? DELIVERY[o.delivery] : SAYS[o.state]);
const tabOf = (o: ShopOrder): Tab => (o.state === "canceled" ? "canceled" : o.delivery === "delivered" || o.delivery === "closed" ? "completed" : "in_progress");

type Tab = "in_progress" | "upcoming" | "completed" | "canceled";

/** Their orders from local stores, by the tab they belong on. */
export function useShopOrders(): (tab: Tab) => ShopOrder[] {
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  useFocusEffect(useCallback(() => {
    let current = true;
    void (async () => {
      const uid = await currentUserId();
      const found = uid ? await fetchShopOrders(uid) : [];
      // What's on screen stays when a refresh fails.
      if (current && found) setOrders(found);
    })();
    return () => { current = false; };
  }, []));
  return (tab) => orders.filter((o) => tabOf(o) === tab);
}

/** Orders from local stores, above the laundry. Nothing shows until there's one. */
export function ShopOrders({ list }: { list: readonly ShopOrder[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  const plus = useShopPlus();
  if (list.length === 0) return null;
  return (
    <>
      <Text variant="title2" accessibilityRole="header" className="mb-3">Local stores</Text>
      <ListGroup className="mb-6" testID="orders-shop">
        {list.map((o) => (
          <View key={o.id}>
          <ListRow
            testID={`shop-order-${o.id}`} title={o.stores.map((s) => s.name).join(", ") || "Local stores"} detail={`${says(o)} · ${whenLabel(o.createdAt)}`}
            value={o.state === "canceled" ? undefined : money(orderTotalCents(o))} trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={() => router.push(`/shop/order/${o.id}`)}
          />
          {plus && o.delivery === "delivered" ? <Again order={o} /> : null}
          </View>
        ))}
      </ListGroup>
    </>
  );
}

/** One tap back into the cart, at today's prices. If something isn't sold now, the order's own page says what. */
function Again({ order }: { order: ShopOrder }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    const done = await orderAgain(order);
    setBusy(false);
    setFailed(!done);
    if (done) { success(); router.push(done.missing.length === 0 ? "/shop/cart" : `/shop/order/${order.id}`); }
  };
  return (
    <View className="px-4 pb-4">
      {failed ? <Text variant="footnote" className="text-danger mb-2" accessibilityRole="alert">That didn't load. Check your connection and try again.</Text> : null}
      <Button title="Order again" variant="secondary" size="md" loading={busy} onPress={() => void go()} testID={`shop-again-${order.id}`} />
    </View>
  );
}
