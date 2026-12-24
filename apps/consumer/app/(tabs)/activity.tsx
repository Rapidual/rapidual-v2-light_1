import { useEffect, useMemo, useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { type ActivityStatus } from "@/data/activityTypes";
import { useActivity } from "@/store/activity";
import { canReorder, reorderBags, reorderStores } from "@/lib/reorder";
import { LiveOrderCard } from "@/components/activity/LiveOrderCard";
import { SafetySection } from "@/components/activity/SafetySection";
import type { OrderStage } from "@rapidual/shared";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, suggestionStats, type SuggestionAction } from "@/lib/suggestions";
import { useRecurring } from "@/store/recurring";
import { usePromo } from "@/store/promo";
import { fetchPickupHistory } from "@/data/repo";
import { LoadState } from "@/components/LoadState";
import { openRetailerSite } from "@/lib/retailerSites";

const TABS: { key: ActivityStatus; label: string }[] = [
  { key: "in_progress", label: "In Progress" },
  { key: "upcoming", label: "Upcoming" },
  { key: "completed", label: "Completed" },
  { key: "canceled", label: "Canceled" },
];

function Chip({ icon, label, onPress, tone = "muted" }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; tone?: "muted" | "orange" | "danger" }) {
  const color = tone === "orange" ? colors.orange : tone === "danger" ? colors.danger : colors.inkMuted;
  return (
    <Pressable onPress={onPress} className="flex-row items-center rounded-full bg-navy-600 border border-navy-500 px-3 py-1.5 active:opacity-80">
      <Ionicons name={icon} size={14} color={color} />
      <Text className="text-xs font-semibold ml-1.5" style={{ color }}>{label}</Text>
    </Pressable>
  );
}

export default function Activity() {
  const router = useRouter();
  const items = useActivity((s) => s.items);
  const load = useActivity((s) => s.status);
  const live = useActivity((s) => s.live);
  const hydrate = useActivity((s) => s.hydrate);
  const cancel = useActivity((s) => s.cancel);
  const [status, setStatus] = useState<ActivityStatus>("in_progress");
  /** Pickup waiting for a second tap, being canceled, or that could not be canceled. */
  const [canceling, setCanceling] = useState<{ id: string; phase: "confirm" | "busy" | "failed" } | null>(null);

  const confirmCancel = async (id: string) => {
    if (canceling?.id !== id || canceling.phase !== "confirm") {
      setCanceling({ id, phase: "confirm" });
      return;
    }
    setCanceling({ id, phase: "busy" });
    const ok = await cancel(id);
    setCanceling(ok ? null : { id, phase: "failed" });
  };

  // Laundry reorder presets the bag count. Retail reorder opens the store site.
  const reorder = (a: (typeof items)[number]) => {
    if (a.kind === "laundry") {
      router.push({ pathname: "/schedule", params: { bags: String(reorderBags(a)) } });
      return;
    }
    for (const id of reorderStores(a)) void openRetailerSite(id);
  };

  const recurringActive = useRecurring((s) => s.active);
  const offers = usePromo((s) => s.offers);
  const [history, setHistory] = useState<{ weekday: number; bags: number }[]>([]);
  useEffect(() => { void fetchPickupHistory().then((h) => h && setHistory(h)); }, []);
  // Before the orders load, "no orders" is unknown, so nothing is suggested from it.
  const suggestions = useMemo(() => (live ? buildSuggestions({ history, items, recurringActive, offers }) : []), [history, items, recurringActive, live, offers]);
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags" || a.kind === "schedule") router.push({ pathname: "/schedule", params: { bags: String(a.bags) } });
    else if (a.kind === "promo") router.push({ pathname: "/schedule", params: { bags: "1", promo: a.code } });
    else if (a.kind === "store") void openRetailerSite(a.retailerId);
    else router.push("/recurring");
  };

  const list = useMemo(() => items.filter((a) => a.status === status), [items, status]);
  // The most recent laundry order in progress gets the live card at the top.
  const liveItem = useMemo(() => items.find((a) => a.kind === "laundry" && a.status === "in_progress") ?? null, [items]);

  return (
    <Screen scroll>
      <Text variant="title" className="pt-2">Activity</Text>
      <Text variant="label" className="mt-1 mb-4">Track your orders and manage your laundry</Text>

      {liveItem ? <LiveOrderCard item={liveItem} /> : null}

      <View className="flex-row rounded-2xl bg-navy-700 border border-navy-600/60 p-1">
        {TABS.map((t) => (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: status === t.key }}
            onPress={() => setStatus(t.key)}
            className={`flex-1 rounded-xl py-2.5 items-center ${status === t.key ? "bg-primary" : ""}`}
          >
            <Text className={`text-sm font-semibold ${status === t.key ? "text-white" : "text-ink-muted"}`}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <View className="mt-4">
        {!live ? (
          <LoadState status={load === "error" ? "error" : "loading"} what="your orders" testID="activity" onRetry={() => void hydrate()} />
        ) : list.length === 0 ? (
          <Card className="items-center py-10">
            <Ionicons name="receipt-outline" size={32} color={colors.inkFaint} />
            <Text variant="label" className="mt-3">Nothing here yet</Text>
            <Text variant="caption" className="mt-1">You'll see order updates and important messages here</Text>
          </Card>
        ) : (
          list.map((a) => (
            <Card
              key={a.id}
              className="mb-3"
              accessible={a.status === "canceled"}
              accessibilityLabel={a.status === "canceled" ? `${a.title}, ${a.subtitle}, ${a.date}` : undefined}
            >
              <View className="flex-row items-center">
                <View className={`w-12 h-12 rounded-2xl items-center justify-center ${a.kind === "laundry" ? "bg-primary/15" : "bg-blue-500/15"}`}>
                  <Ionicons name={a.icon as keyof typeof Ionicons.glyphMap} size={22} color={a.kind === "laundry" ? colors.orange : "#60A5FA"} />
                </View>
                <View className="flex-1 ml-3">
                  <Text variant="heading" className="text-base">{a.title}</Text>
                  <Text variant="caption" className="mt-0.5">{a.subtitle}</Text>
                  <Text variant="caption" className="mt-0.5 text-ink-faint">{a.date}</Text>
                </View>
                {a.status === "canceled" ? null : (
                  <View className="items-end">
                    <Text variant="body" className="font-semibold">{a.amount === null ? "After count" : currency(a.amount)}</Text>
                    {a.estimated && a.amount !== null ? <Text variant="caption">est.</Text> : null}
                  </View>
                )}
              </View>

              {a.status === "canceled" ? null : (
              <View className="flex-row flex-wrap gap-2 mt-3 pt-3 border-t border-navy-600/60">
                {a.status === "in_progress" && a.kind === "laundry" ? (
                  <>
                    <Chip icon="navigate" label="Track" tone="orange" onPress={() => router.push(`/track?id=${a.id}`)} />
                    <Chip icon="qr-code" label="Bag tags" onPress={() => router.push(`/bag-tags/${a.id}`)} />
                  </>
                ) : null}
                {a.status === "in_progress" && a.kind === "retail" ? (
                  <Chip icon="cube" label="Out for delivery" onPress={() => {}} />
                ) : null}

                {a.status === "upcoming" ? (
                  <>
                    {a.kind === "laundry" ? (
                      <Chip
                        icon="close"
                        label={canceling?.id !== a.id || canceling.phase === "failed" ? "Cancel" : canceling.phase === "busy" ? "Canceling…" : "Tap again to cancel"}
                        tone="danger"
                        onPress={() => void confirmCancel(a.id)}
                      />
                    ) : null}
                  </>
                ) : null}

                {a.status === "completed" && a.kind === "laundry" ? (
                  <>
                    <Chip icon="refresh" label="Reorder" tone="orange" onPress={() => reorder(a)} />
                    {a.rated ? (
                      <Chip icon="star" label="Rated" onPress={() => {}} />
                    ) : (
                      <Chip icon="star-outline" label="Rate" tone="orange" onPress={() => router.push(`/rate/${a.id}`)} />
                    )}
                    <Chip icon="receipt" label="Receipt" onPress={() => router.push(`/receipt/${a.id}`)} />
                    <Chip icon="alert-circle" label="Issue" onPress={() => router.push(`/report/${a.id}`)} />
                  </>
                ) : null}
                {a.status === "completed" && a.kind === "retail" ? (
                  <>
                    {canReorder(a) ? <Chip icon="refresh" label="Reorder" tone="orange" onPress={() => reorder(a)} /> : null}
                    <Chip icon="receipt" label="Receipt" onPress={() => router.push(`/orders/${a.id}`)} />
                    <Chip icon="alert-circle" label="Issue" onPress={() => router.push(`/report/${a.id}`)} />
                  </>
                ) : null}
              </View>
              )}

              {canceling?.id === a.id && canceling.phase === "confirm" ? (
                <Text variant="caption" className="mt-2">To change the day, cancel this pickup and book a new one. You pay only after we count your bags.</Text>
              ) : null}
              {canceling?.id === a.id && canceling.phase === "failed" ? (
                <Text variant="caption" className="mt-2 text-danger" accessibilityRole="alert">We couldn't cancel this pickup. It's still booked. Try again.</Text>
              ) : null}
            </Card>
          ))
        )}
      </View>

      <View className="mt-2">
        <PersonalSuggestions suggestions={suggestions} stats={suggestionStats(items)} onAction={onSuggestion} showStats={live} />
      </View>

      <SafetySection
        order={liveItem ? { id: liveItem.id, stage: (liveItem.stage as OrderStage) ?? "washing", bags: liveItem.bags ?? 1 } : null}
      />
    </Screen>
  );
}
