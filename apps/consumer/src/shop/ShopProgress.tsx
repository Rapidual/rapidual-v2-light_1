import { useEffect, useRef } from "react";
import { View } from "react-native";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import type { ShopOrder } from "@/data/shopOrder";
import { success } from "@/lib/haptics";

const STEPS = ["Ordered", "Packed", "On its way", "Delivered"] as const;

/** How far along it is, from what the server says and nothing else. Null when there's no "along": canceled, or not paid yet. */
export function stepOf(o: Pick<ShopOrder, "state" | "delivery">): number | null {
  if (o.state === "placed") return 0;
  if (o.state !== "confirmed") return null;
  if (o.delivery === "delivered") return 3;
  if (o.delivery === "on_the_way") return 2;
  return o.delivery === null || o.delivery === "waiting" ? 1 : null;
}

/** Four steps, filled as they happen. The phone taps once when one does while they're looking. */
export function ShopProgress({ order }: { order: ShopOrder }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const at = stepOf(order);
  const was = useRef(at);
  useEffect(() => {
    if (at !== null && was.current !== null && at > was.current) success();
    was.current = at;
  }, [at]);
  if (at === null) return null;
  return (
    <View className="mt-5" testID="shop-progress" accessible accessibilityRole="progressbar" accessibilityLabel={`${STEPS[at]}. Step ${at + 1} of ${STEPS.length}`} accessibilityValue={{ min: 1, max: STEPS.length, now: at + 1 }}>
      <View className="flex-row" style={{ gap: 6 }}>
        {STEPS.map((s, i) => <View key={s} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= at ? colors.primary : colors.line }} />)}
      </View>
      {large ? null : (
        <View className="flex-row mt-2" style={{ gap: 6 }}>
          {STEPS.map((s, i) => <Text key={s} variant="caption" className="flex-1" style={{ color: i <= at ? colors.ink : colors.ink3, fontWeight: i === at ? "700" : "500" }}>{s}</Text>)}
        </View>
      )}
    </View>
  );
}
