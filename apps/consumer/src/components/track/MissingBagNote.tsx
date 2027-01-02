import { useEffect, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Text } from "@rapidual/ui";
import { callSupport } from "@/lib/reach";
import { supabase } from "@/lib/supabase";
import { useColors } from "@/theme/tokens";

export interface TheirMissing { id: string; seq: number; of: number; status: "open" | "found" | "lost"; late: boolean; held: boolean; charged: boolean; back: boolean }

export function readTheirs(v: unknown): TheirMissing[] {
  return (Array.isArray(v) ? v : []).flatMap((o): TheirMissing[] => {
    const r = typeof o === "object" && o !== null ? (o as Record<string, unknown>) : {};
    return typeof r.id === "string" && typeof r.seq === "number" && typeof r.of === "number" && (r.status === "open" || r.status === "found" || r.status === "lost")
      ? [{ id: r.id, seq: r.seq, of: r.of, status: r.status, late: r.late === true, held: r.held === true, charged: r.charged === true, back: r.back === true }] : [];
  });
}

/** What to say about one, or null when there's nothing left to say: it's back with the rest. */
export function missingWords(m: TheirMissing): { title: string; body: string } | null {
  if (m.status === "open") return m.held
    ? { title: "We're looking for your bag", body: `We picked it up and can't find it right now. We'll tell you as soon as we know.${m.charged ? "" : " You haven't been charged."}` }
    : { title: "We're looking for one of your bags", body: `The rest of your order is going ahead. We'll tell you as soon as we find it.${m.charged ? "" : " You only pay for the bags we count."}` };
  if (m.status === "lost") return { title: "We couldn't find one of your bags", body: "We're sorry. We'll call you to make it right, or call us any time." };
  return m.late && !m.back ? { title: "We found your other bag", body: "We'll wash it and call you about bringing it back. There's no extra charge." } : null;
}

/** `pulse` changes when their bags do, which is when this could have too. */
export function MissingBagNote({ orderId, pulse }: { orderId: string; pulse: string }) {
  const colors = useColors();
  const [theirs, setTheirs] = useState<TheirMissing[]>([]);
  useEffect(() => {
    let here = true;
    // An older server doesn't have it, and no answer changes nothing.
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("order_missing_bags", { p_order: orderId });
        if (here && !error) setTheirs(readTheirs(data));
      } catch { /* No signal. */ }
    })();
    return () => { here = false; };
  }, [orderId, pulse]);
  return theirs.flatMap((m) => { const w = missingWords(m); return w ? [
    <Card key={m.id} className="mt-4" testID="missing-note">
      <View className="flex-row items-start" accessible accessibilityLabel={`${w.title}. ${w.body}`}>
        <Ionicons name={m.status === "found" ? "checkmark-circle" : "search"} size={22} color={m.status === "found" ? colors.success : colors.ink} style={{ marginTop: 2 }} />
        <View className="flex-1 ml-3">
          <Text variant="headline">{w.title}</Text>
          <Text variant="body" className="mt-1">{w.body}</Text>
        </View>
      </View>
      <Button title="Call us" variant="ghost" size="md" className="mt-2" testID="missing-call" onPress={callSupport} />
    </Card>,
  ] : []; });
}
