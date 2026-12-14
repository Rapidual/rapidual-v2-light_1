import { useEffect, useMemo, useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { type ActivityStatus } from "@/mock/activity";
import { useActivity } from "@/store/activity";
import { useCart } from "@/store/cart";
import { canReorder, reorderBags, retailReorder } from "@/lib/reorder";
import { LiveOrderCard } from "@/components/activity/LiveOrderCard";
import { SafetySection } from "@/components/activity/SafetySection";
import type { OrderStage } from "@rapidual/shared";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, suggestionStats, type SuggestionAction } from "@/lib/suggestions";
import { useRecurring } from "@/store/recurring";
import { fetchPickupHistory } from "@/data/repo";
import { PICKUP_HISTORY } from "@/mock/history";

const TABS: { key: ActivityStatus; label: string }[] = [
  { key: "in_progress", label: "In Progress" },
  { key: "upcoming", label: "Upcoming" },
  { key: "completed", label: "Completed" },
];

const RESCHEDULE_DAYS = ["Wed, 9:00 AM", "Fri, 9:00 AM", "Sat, 11:00 AM"];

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
  const reschedule = useActivity((s) => s.reschedule);
  const cancel = useActivity((s) => s.cancel);
  const [status, setStatus] = useState<ActivityStatus>("in_progress");
  const [editing, setEditing] = useState<string | null>(null);
  const addToCart = useCart((s) => s.add);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);

  // Reorder: laundry presets the bag count in the schedule flow; retail puts
  // the same items back in the cart (skipping anything no longer sold).
  const reorder = (a: (typeof items)[number]) => {
    if (a.kind === "laundry") {
      router.push({ pathname: "/schedule", params: { bags: String(reorderBags(a)) } });
      return;
    }
    const { add, skipped } = retailReorder(a);
    for (const [id, qty] of Object.entries(add)) for (let i = 0; i < qty; i++) addToCart(id);
    if (skipped > 0) setNote({ id: a.id, text: `${skipped} item${skipped === 1 ? "" : "s"} couldn't be added because ${skipped === 1 ? "it's" : "they're"} not available right now.` });
    router.push("/cart");
  };

  const recurringActive = useRecurring((s) => s.active);
  const [history, setHistory] = useState(PICKUP_HISTORY);
  useEffect(() => { void fetchPickupHistory().then((h) => h && setHistory(h)); }, []);
  const suggestions = useMemo(() => buildSuggestions({ history, items, recurringActive }), [history, items, recurringActive]);
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags" || a.kind === "schedule") router.push({ pathname: "/schedule", params: { bags: String(a.bags) } });
    else if (a.kind === "promo") router.push({ pathname: "/schedule", params: { bags: "1", promo: a.code } });
    else if (a.kind === "store") router.push(`/retailer/${a.retailerId}`);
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
          <Pressable key={t.key} onPress={() => setStatus(t.key)} className={`flex-1 rounded-xl py-2.5 items-center ${status === t.key ? "bg-orange-500" : ""}`}>
            <Text className={`text-sm font-semibold ${status === t.key ? "text-white" : "text-ink-muted"}`}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <View className="mt-4">
        {list.length === 0 ? (
          <Card className="items-center py-10">
            <Ionicons name="receipt-outline" size={32} color={colors.inkFaint} />
            <Text variant="label" className="mt-3">Nothing here yet</Text>
            <Text variant="caption" className="mt-1">You'll see order updates and important messages here</Text>
          </Card>
        ) : (
          list.map((a) => (
            <Card key={a.id} className="mb-3">
              <View className="flex-row items-center">
                <View className={`w-12 h-12 rounded-2xl items-center justify-center ${a.kind === "laundry" ? "bg-orange-500/15" : "bg-blue-500/15"}`}>
                  <Ionicons name={a.icon as keyof typeof Ionicons.glyphMap} size={22} color={a.kind === "laundry" ? colors.orange : "#60A5FA"} />
                </View>
                <View className="flex-1 ml-3">
                  <Text variant="heading" className="text-base">{a.title}</Text>
                  <Text variant="caption" className="mt-0.5">{a.subtitle}</Text>
                  <Text variant="caption" className="mt-0.5 text-ink-faint">{a.date}</Text>
                </View>
                <Text variant="body" className="font-semibold">{currency(a.amount)}</Text>
              </View>

              {/* Per-status actions */}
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
                    <Chip icon="calendar" label={editing === a.id ? "Pick a day" : "Reschedule"} tone="orange" onPress={() => setEditing(editing === a.id ? null : a.id)} />
                    <Chip icon="close" label="Cancel" tone="danger" onPress={() => cancel(a.id)} />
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
                    <Chip icon="receipt" label="Receipt" onPress={() => router.push(`/receipt/${a.id}?bags=${reorderBags(a)}`)} />
                    <Chip icon="alert-circle" label="Issue" onPress={() => router.push(`/report/${a.id}`)} />
                  </>
                ) : null}
                {a.status === "completed" && a.kind === "retail" ? (
                  <>
                    {canReorder(a) ? <Chip icon="refresh" label="Reorder" tone="orange" onPress={() => reorder(a)} /> : null}
                    <Chip icon="receipt" label="Receipt" onPress={() => router.push(`/receipt/${a.id}?bags=1`)} />
                    <Chip icon="alert-circle" label="Issue" onPress={() => router.push(`/report/${a.id}`)} />
                  </>
                ) : null}
              </View>

              {note?.id === a.id ? <Text variant="caption" className="mt-2 text-ink-muted">{note.text}</Text> : null}

              {editing === a.id ? (
                <View className="flex-row flex-wrap gap-2 mt-3">
                  {RESCHEDULE_DAYS.map((d) => (
                    <Pressable key={d} onPress={() => { reschedule(a.id, d); setEditing(null); }} className="rounded-xl bg-navy-600 border border-navy-500 px-3 py-2 active:opacity-80">
                      <Text className="text-ink text-sm">{d}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </Card>
          ))
        )}
      </View>

      <View className="mt-2">
        <PersonalSuggestions suggestions={suggestions} stats={suggestionStats(items)} onAction={onSuggestion} />
      </View>

      <SafetySection
        order={liveItem ? { id: liveItem.id, stage: (liveItem.stage as OrderStage) ?? "washing", bags: liveItem.bags ?? 1 } : null}
      />
    </Screen>
  );
}
