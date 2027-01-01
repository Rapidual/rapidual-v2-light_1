import { useState, type ReactNode } from "react";
import { View, Pressable, Modal } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, Card, space, useLargeText } from "@rapidual/ui";
import { measuredMiles } from "@/lib/impact";
import { useImpact } from "@/store/impact";
import { currency, savingsFor, orderValue, SAVINGS_EXPLAINERS } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";

const LB_PER_KG = 2.20462;

type MetricKey = "water" | "energy" | "co2" | "time" | "value";

// "How we calculate" text comes from the same constants file as the numbers,
// so the explanation can never drift from what the card shows.
const EXPLAIN: Record<MetricKey, string> = SAVINGS_EXPLAINERS;

function InfoTip({ label, lines, color = "#FFFFFF" }: { label: string; lines: string[]; color?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        hitSlop={13}
      >
        <Ionicons name="information-circle-outline" size={18} color={color} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={() => setOpen(false)} style={{ flex: 1, justifyContent: "center", padding: space[5], backgroundColor: "rgba(0,0,0,0.4)" }}>
          <Pressable accessibilityRole="text" onPress={() => undefined}>
            <View style={{ backgroundColor: "#17181C", borderRadius: space[4], padding: space[4] }}>
              {lines.map((line) => (
                <Text key={line} variant="caption" style={{ color: "#FFFFFF", textAlign: "center", marginTop: space[1] }}>{line}</Text>
              ))}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/**
 * The original web app's "Environmental & Cost Savings" card: four tap-to-explain
 * tiles plus Total Cost Savings and Real Order Price. Figures are computed from
 * the cited constants in @rapidual/utils (see SOURCES.md), not hardcoded.
 * Used on Home, live with the bag picker.
 */
export function SavingsCard({ bagCount, orderTotal, footer }: { bagCount: number; orderTotal: number; footer?: ReactNode }) {
  const colors = useColors();
  const large = useLargeText();
  const s = savingsFor(bagCount);
  const { savings, realPrice } = orderValue(orderTotal, bagCount);
  // Out-of-pocket part only: water and electricity. Time is an assigned value.
  const cash = Math.round((s.value.water + s.value.energy) * 100) / 100;
  const [open, setOpen] = useState<MetricKey | null>(null);

  // Only from a route that was really measured. This isn't a bag count times a guess.
  const measured = useImpact((i) => (i.snapshot ? measuredMiles(i.snapshot) : null)?.co2Kg ?? null);
  const routeCo2 = measured === null ? null : (measured * LB_PER_KG).toFixed(1);

  const metrics: { key: MetricKey; value: string; unit: string; said?: string; icon: keyof typeof Ionicons.glyphMap; tint: string }[] = [
    { key: "water", value: String(s.gallons), unit: "Gallons of water", icon: "water", tint: "#60A5FA" },
    { key: "energy", value: s.kwh.toFixed(1), unit: "kWh of electricity", icon: "flash", tint: "#F59E0B" },
    routeCo2
      ? { key: "co2", value: routeCo2, unit: "Pounds CO₂, your routes", icon: "leaf", tint: "#34D399" }
      : { key: "co2", value: "Soon", unit: "CO₂ from your routes", said: "CO₂ from your routes, coming soon", icon: "leaf", tint: "#34D399" },
    { key: "time", value: String(s.minutes), unit: "Minutes of your time", icon: "timer", tint: "#A78BFA" },
  ];

  return (
    <View>
      <View className="rounded-2xl bg-success/10 px-3 py-3 items-center flex-row justify-center">
        <Ionicons name="trending-up" size={16} color={colors.success} />
        <Text className="text-success font-semibold ml-2" style={{ flexShrink: 1 }}>Environmental &amp; Cost Savings</Text>
      </View>
      <Text variant="footnote" className="mt-2 text-center" testID="savings-estimates">Water, power, and time are estimates. Tap to see how.</Text>

      <View className="flex-row flex-wrap justify-between mt-3">
        {metrics.map((m) => (
          <Pressable key={m.key} onPress={() => { tick(); setOpen((o) => (o === m.key ? null : m.key)); }} accessibilityRole="button" accessibilityLabel={m.said ?? `${m.value} ${m.unit}`} accessibilityState={{ expanded: open === m.key }} className={`${large ? "w-full" : "w-[48.5%]"} mb-3`}>
            <Card className={`items-center py-4 ${open === m.key ? "border-orange-500" : ""}`}>
              <View className="w-11 h-11 rounded-full items-center justify-center" style={{ backgroundColor: m.tint + "22" }}>
                <Ionicons name={m.icon} size={20} color={m.tint} />
              </View>
              <Text variant="title" className="mt-2">{m.value}</Text>
              <Text variant="caption">{m.unit}</Text>
            </Card>
          </Pressable>
        ))}
      </View>

      {open ? (
        <View className="rounded-xl bg-navy-700 border border-navy-600/60" style={{ padding: space[3], marginBottom: space[2] }}>
          <Text variant="caption">{EXPLAIN[open]}</Text>
        </View>
      ) : null}

      <View style={{ flexDirection: large ? "column" : "row", gap: space[3], marginTop: space[2] }}>
        <View className={`${large ? "" : "flex-1"} rounded-2xl items-center`} style={{ backgroundColor: "#0B7A52", padding: space[4] }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text className="text-white/90 font-semibold text-center" style={{ flex: 1 }}>Total Cost Savings</Text>
            <InfoTip
              label="How we calculate Total Cost Savings"
              lines={[
                "your utility and time value",
                `${currency(cash)} is water and power you don't pay for`,
              ]}
            />
          </View>
          <Text variant="title2" style={{ color: "#FFFFFF", marginTop: space[1] }}>{currency(savings)}</Text>
          <Text variant="footnote" style={{ color: "#FFFFFF", textAlign: "center" }}>Water, power, and time</Text>
        </View>
        <View className={`${large ? "" : "flex-1"} rounded-2xl items-center`} style={{ backgroundColor: colors.primary, padding: space[4] }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text className="text-on-primary font-semibold text-center" style={{ flex: 1 }}>Real Order Price</Text>
            <InfoTip
              color={colors.onPrimary}
              label="How we calculate Real Order Price"
              lines={[
                "after your utility and time value",
                ...(realPrice < 0 ? [`${currency(orderTotal)} for the bags, less ${currency(savings)} you save, is ${currency(realPrice)}`] : []),
              ]}
            />
          </View>
          {realPrice < 0 ? (
            // "-$3.55" alone read as a mistake. The figure is the same, said the way a person would.
            <View className="items-center" accessible accessibilityLabel={`You come out ${currency(-realPrice)} ahead`} testID="real-price">
              <Text variant="title2" style={{ color: colors.onPrimary, marginTop: space[1] }}>+{currency(-realPrice)}</Text>
              <Text variant="footnote" style={{ color: colors.onPrimary, textAlign: "center" }}>You come out ahead</Text>
            </View>
          ) : (
            <Text variant="title2" testID="real-price" style={{ color: colors.onPrimary, marginTop: space[1] }}>{currency(realPrice)}</Text>
          )}
        </View>
      </View>
      {footer}
    </View>
  );
}
