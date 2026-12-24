import { useCallback, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { fetchShopOrders, orderTotalCents, type ShopOrder } from "@/data/shopOrder";
import { currentUserId } from "@/lib/live";
import { money } from "./ShopParts";

const SAYS: Record<ShopOrder["state"], string> = { placing: "Finishing your order", placed: "The stores are checking", confirmed: "Confirmed", canceled: "Canceled", expired: "Canceled" };

type Tab = "in_progress" | "upcoming" | "completed" | "canceled";

/** Their orders from local stores that belong on one tab. */
export function useShopOrders(tab: Tab): ShopOrder[] {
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
  return orders.filter((o) => (o.state === "canceled" ? "canceled" : "in_progress") === tab);
}

/** Orders from local stores, above the laundry. Nothing shows until there's one. */
export function ShopOrders({ list }: { list: readonly ShopOrder[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  if (list.length === 0) return null;
  return (
    <>
      <Text variant="title2" accessibilityRole="header" className="mb-3">Local stores</Text>
      <ListGroup className="mb-6" testID="orders-shop">
        {list.map((o) => (
          <ListRow
            key={o.id} testID={`shop-order-${o.id}`} title={o.stores.map((s) => s.name).join(", ") || "Local stores"} detail={`${SAYS[o.state]} · ${whenLabel(o.createdAt)}`}
            value={o.state === "canceled" ? undefined : money(orderTotalCents(o))} trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={() => router.push(`/shop/order/${o.id}`)}
          />
        ))}
      </ListGroup>
    </>
  );
}
