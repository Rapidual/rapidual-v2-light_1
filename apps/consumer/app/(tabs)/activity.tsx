import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchActiveJob } from "@/data/onDemand";
import { Pressable, View } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Badge, Card, ConfirmSheet, EmptyState, Screen, Text, useLargeText } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import type { ActivityItem, ActivityStatus } from "@/data/activityTypes";
import { useBigStores } from "@/data/bigStores";
import { readyTrack } from "@/hooks/useTrackedOrder";
import { useActivity } from "@/store/activity";
import { canReorder, reorderBags, reorderStores } from "@/lib/reorder";
import { LiveOrderCard } from "@/components/activity/LiveOrderCard";
import { ShopOrders, useShopOrders } from "@/components/shop/ShopOrders";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, type SuggestionAction } from "@/lib/suggestions";
import { useRecurring } from "@/store/recurring";
import { usePromo } from "@/store/promo";
import { fetchPickupHistory } from "@/data/repo";
import { LoadState } from "@/components/LoadState";
import { openRetailerSite } from "@/lib/retailerSites";

const TABS: { key: ActivityStatus; label: string; empty: string }[] = [
  { key: "in_progress", label: "Now", empty: "Nothing on the way" },
  { key: "upcoming", label: "Upcoming", empty: "No upcoming pickups" },
  { key: "completed", label: "Done", empty: "No finished orders yet" },
  { key: "canceled", label: "Canceled", empty: "Nothing canceled" },
];

function Action({ icon, label, onPress, tone = "plain", testID }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; tone?: "plain" | "primary" | "danger"; testID?: string }) {
  const colors = useColors();
  const color = tone === "primary" ? colors.primary : tone === "danger" ? colors.danger : colors.ink2;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={{ minHeight: 44 }} className="flex-row items-center rounded-2xl bg-surface-2 px-3 active:opacity-70">
      <Ionicons name={icon} size={16} color={color} />
      <Text variant="subhead" className="ml-1.5" style={{ color, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/** Every order, with the one on its way at the top. */
export default function Orders() {
  const colors = useColors();
  const router = useRouter();
  const large = useLargeText();
  const items = useActivity((s) => s.items);
  const load = useActivity((s) => s.status);
  const live = useActivity((s) => s.live);
  const hydrate = useActivity((s) => s.hydrate);
  const cancel = useActivity((s) => s.cancel);
  // Every visit asks again. What's already here stays on screen while it does.
  useFocusEffect(useCallback(() => { void hydrate(); }, [hydrate]));
  const [picked, setStatus] = useState<ActivityStatus | null>(null);
  const [canceling, setCanceling] = useState<{ item: ActivityItem; busy: boolean; failed: boolean } | null>(null);

  const askToCancel = async (item: ActivityItem) => {
    // A "Pick up now" pickup may have a fee that belongs to the driver, so it's canceled where that's shown.
    if ((await fetchActiveJob())?.orderId === item.id) router.push("/pickup-now");
    else setCanceling({ item, busy: false, failed: false });
  };
  const confirmCancel = async () => {
    if (!canceling || canceling.busy) return;
    setCanceling({ ...canceling, busy: true, failed: false });
    const ok = await cancel(canceling.item.id);
    setCanceling(ok ? null : { ...canceling, busy: false, failed: true });
  };

  // Laundry reorder presets the bag count. Retail reorder opens the store site.
  const reorder = (a: ActivityItem) => {
    if (a.kind === "laundry") {
      router.push({ pathname: "/schedule", params: { bags: String(reorderBags(a)) } });
      return;
    }
    for (const id of reorderStores(a)) void openRetailerSite(id);
  };

  const recurringActive = useRecurring((s) => s.active);
  const offers = usePromo((s) => s.offers);
  const big = useBigStores();
  const [history, setHistory] = useState<{ weekday: number; bags: number }[]>([]);
  useEffect(() => { void fetchPickupHistory().then((h) => h && setHistory(h)); }, []);
  // Before the orders load, "no orders" is unknown, so nothing is suggested from it.
  const suggestions = useMemo(() => (live ? buildSuggestions({ history, items, recurringActive, offers, stores: big.map((s) => s.id) }) : []), [history, items, recurringActive, live, offers, big]);
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags" || a.kind === "schedule") router.push({ pathname: "/schedule", params: { bags: String(a.bags) } });
    else if (a.kind === "promo") router.push({ pathname: "/schedule", params: { bags: "1", promo: a.code } });
    else if (a.kind === "store") void openRetailerSite(a.retailerId);
    else router.push("/recurring");
  };

  // The laundry order on its way gets the live card, so the list below doesn't repeat it.
  const liveItem = useMemo(() => items.find((a) => a.kind === "laundry" && a.status === "in_progress") ?? null, [items]);
  // Until they pick a tab, it opens on what's happening now, or what's next.
  const shopOrdersOn = useShopOrders();
  const status: ActivityStatus = picked ?? (items.some((a) => a.status === "in_progress") || shopOrdersOn("in_progress").length > 0 || !items.some((a) => a.status === "upcoming") ? "in_progress" : "upcoming");
  const list = useMemo(() => items.filter((a) => a.status === status && a.id !== liveItem?.id), [items, status, liveItem]);
  const next = liveItem?.id ?? items.find((a) => a.kind === "laundry" && a.status === "upcoming")?.id;
  useEffect(() => { if (next) void readyTrack(next); }, [next]);
  const tab = TABS.find((t) => t.key === status) ?? TABS[0]!;
  const shopOrders = shopOrdersOn(status);
  const nothing = list.length === 0 && shopOrders.length === 0 && !(status === "in_progress" && liveItem);

  return (
    <Screen scroll onRefresh={hydrate}>
      <Text variant="title" accessibilityRole="header" className="pt-2 mb-4">Orders</Text>

      <View className={`${large ? "" : "flex-row"} rounded-2xl bg-surface-2 p-1 mb-4`} accessibilityRole="tablist">
        {TABS.map((t) => {
          const selected = status === t.key;
          return (
            <Pressable
              key={t.key}
              accessibilityRole="tab"
              accessibilityLabel={t.label}
              accessibilityState={{ selected }}
              onPress={() => { tick(); setStatus(t.key); }}
              testID={`orders-tab-${t.key}`}
              style={{ minHeight: 44 }}
              className={`${large ? "" : "flex-1"} rounded-xl items-center justify-center py-1 ${selected ? "bg-surface" : ""}`}
            >
              <Text variant="subhead" style={{ color: selected ? colors.ink : colors.ink2, fontWeight: selected ? "700" : "500" }}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ShopOrders list={shopOrders} />

      {status === "in_progress" && liveItem ? <LiveOrderCard item={liveItem} /> : null}

      {!live ? (
        <LoadState status={load === "error" ? "error" : "loading"} what="your orders" testID="activity" onRetry={() => void hydrate()} />
      ) : nothing ? (
        <EmptyState
          testID="orders-empty"
          icon={<Ionicons name="receipt-outline" size={32} color={colors.ink3} />}
          title={tab.empty}
          action={{ label: "Book a pickup", onPress: () => router.push("/schedule"), testID: "orders-book" }}
          secondary={{ label: "Shop local stores", onPress: () => router.navigate("/marketplace"), testID: "orders-shop-stores" }}
        />
      ) : list.map((a) => (
        <Card key={a.id} className="mb-3" testID={`order-${a.id}`}>
          <View className={large ? "" : "flex-row items-start"}>
            <View className="w-11 h-11 rounded-2xl items-center justify-center bg-primary-soft" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Ionicons name={a.icon as keyof typeof Ionicons.glyphMap} size={20} color={colors.primary} />
            </View>
            <View className={large ? "mt-2" : "flex-1 ml-3"} accessible accessibilityLabel={`${a.title}, ${a.subtitle}, ${a.date}`}>
              <Text variant="heading">{a.title}</Text>
              <Text variant="footnote" className="mt-0.5">{a.subtitle}</Text>
              <Text variant="footnote" className="mt-0.5">{a.date}</Text>
            </View>
            {a.status === "canceled" ? null : (
              <View className={large ? "mt-2" : "items-end ml-2"}>
                <Text variant="headline">{a.amount === null ? "After count" : currency(a.amount)}</Text>
                {a.estimated && a.amount !== null ? <Text variant="footnote">estimate</Text> : null}
              </View>
            )}
          </View>

          {a.status === "canceled" ? null : (
            <View className="flex-row flex-wrap items-center mt-3 pt-3 border-t border-line" style={{ gap: 8 }}>
              {a.kind === "laundry" && (a.status === "in_progress" || a.status === "upcoming") ? (
                <Action icon="navigate" label={a.status === "upcoming" ? "Details" : "Track"} tone="primary" onPress={() => router.push(`/track?id=${a.id}`)} />
              ) : null}
              {a.kind === "retail" && a.status === "in_progress" ? <Badge label="Out for delivery" tone="navy" /> : null}
              {a.kind === "laundry" && a.status === "upcoming" ? (
                <Action icon="close" label="Cancel" tone="danger" testID={`cancel-${a.id}`} onPress={() => void askToCancel(a)} />
              ) : null}
              {a.status === "completed" ? (
                <>
                  {a.kind === "laundry" || canReorder(a) ? <Action icon="refresh" label="Reorder" tone="primary" onPress={() => reorder(a)} /> : null}
                  {a.kind === "laundry" && !a.rated ? <Action icon="star-outline" label="Rate" onPress={() => router.push(`/rate/${a.id}`)} /> : null}
                  <Action icon="receipt" label="Receipt" onPress={() => router.push(a.kind === "laundry" ? `/receipt/${a.id}` : `/orders/${a.id}`)} />
                  <Action icon="alert-circle" label="Get help" onPress={() => router.push(`/report/${a.id}`)} />
                </>
              ) : null}
            </View>
          )}
        </Card>
      ))}

      <View className="mt-4"><PersonalSuggestions suggestions={suggestions} onAction={onSuggestion} /></View>

      <ConfirmSheet
        testID="cancel"
        open={canceling !== null}
        title="Cancel this pickup?"
        body={`${canceling ? `${reorderBags(canceling.item)} ${reorderBags(canceling.item) === 1 ? "bag" : "bags"} on ${canceling.item.date}. ` : ""}It's free to cancel, and you can book another day any time.`}
        confirmLabel="Cancel pickup"
        cancelLabel="Keep it"
        destructive
        busy={canceling?.busy ?? false}
        error={canceling?.failed ? "We couldn't cancel this pickup. It's still booked. Try again." : null}
        onConfirm={() => void confirmCancel()}
        onCancel={() => setCanceling(null)}
      />
    </Screen>
  );
}
