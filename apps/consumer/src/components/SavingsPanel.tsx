import { useState, type ReactNode } from "react";
import { View, Pressable, TextInput, Modal } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, space } from "@rapidual/ui";
import { currency, savingsFor, orderValue, SAVINGS_EXPLAINERS } from "@rapidual/utils";
import { colors } from "@/theme/tokens";

type MetricKey = "water" | "energy" | "co2" | "time" | "value";

// "How we calculate" text comes from the same constants file as the numbers,
// so the explanation can never drift from what the card shows.
const EXPLAIN: Record<MetricKey, string> = SAVINGS_EXPLAINERS;

function InfoTip({ label, lines }: { label: string; lines: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        hitSlop={space[2]}
      >
        <Ionicons name="information-circle-outline" size={18} color="#FFFFFF" />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable accessibilityLabel="Dismiss" onPress={() => setOpen(false)} style={{ flex: 1, justifyContent: "center", padding: space[5], backgroundColor: "rgba(0,0,0,0.4)" }}>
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

export interface SavingsPanelProps {
  bagCount: number;
  orderTotal: number;
  promoCode: string;
  setPromoCode: (s: string) => void;
  applyPromo: () => void;
  promoNote: string | null;
  promoActive: boolean;
  discount: number;
  dueNow: number;
  pointsToEarn: number;
}

/**
 * The original web app's "Environmental & Cost Savings" card: four tap-to-explain
 * tiles plus Total Cost Savings and Real Order Price. Figures are computed from
 * the cited constants in @rapidual/utils (see SOURCES.md), not hardcoded.
 * Used on Home (live with the bag picker) and inside SavingsPanel at Review.
 */
export function SavingsCard({ bagCount, orderTotal, footer }: { bagCount: number; orderTotal: number; footer?: ReactNode }) {
  const s = savingsFor(bagCount);
  const { savings, realPrice } = orderValue(orderTotal, bagCount);
  // Out-of-pocket part only: water and electricity. CO2 and time are assigned values.
  const cash = Math.round((s.value.water + s.value.energy) * 100) / 100;
  const [open, setOpen] = useState<MetricKey | null>(null);

  const metrics: { key: MetricKey; value: string; unit: string; icon: keyof typeof Ionicons.glyphMap; tint: string; bar: number }[] = [
    { key: "water", value: String(s.gallons), unit: "Gallons of water", icon: "water", tint: "#60A5FA", bar: 0.8 },
    { key: "energy", value: s.kwh.toFixed(1), unit: "kWh of electricity", icon: "flash", tint: "#F59E0B", bar: 0.55 },
    { key: "co2", value: s.co2.toFixed(1), unit: "Pounds CO₂", icon: "leaf", tint: "#34D399", bar: 0.45 },
    { key: "time", value: String(s.minutes), unit: "Minutes of your time", icon: "timer", tint: "#A78BFA", bar: 0.7 },
  ];

  return (
    <View>
      <View className="rounded-2xl bg-success/10 py-3 items-center flex-row justify-center">
        <Ionicons name="trending-up" size={16} color={colors.success} />
        <Text className="text-success font-semibold ml-2">Environmental &amp; Cost Savings</Text>
      </View>

      <View className="flex-row flex-wrap justify-between mt-3">
        {metrics.map((m) => (
          <Pressable key={m.key} onPress={() => setOpen((o) => (o === m.key ? null : m.key))} className="w-[48.5%] mb-3">
            <Card className={`items-center py-4 ${open === m.key ? "border-orange-500" : ""}`}>
              <View className="w-11 h-11 rounded-full items-center justify-center" style={{ backgroundColor: m.tint + "22" }}>
                <Ionicons name={m.icon} size={20} color={m.tint} />
              </View>
              <Text variant="title" className="mt-2">{m.value}</Text>
              <Text variant="caption">{m.unit}</Text>
              <View className="h-1.5 rounded-full bg-navy-600 w-full mt-3 overflow-hidden">
                <View className="h-full rounded-full" style={{ width: `${m.bar * 100}%`, backgroundColor: m.tint }} />
              </View>
            </Card>
          </Pressable>
        ))}
      </View>

      {open ? (
        <View className="rounded-xl bg-navy-700 border border-navy-600/60" style={{ padding: space[3], marginBottom: space[2] }}>
          <Text variant="caption">{EXPLAIN[open]}</Text>
        </View>
      ) : null}

      <View style={{ flexDirection: "row", gap: space[3], marginTop: space[2] }}>
        <View className="flex-1 rounded-2xl items-center" style={{ backgroundColor: "#10B981", padding: space[4] }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text className="text-white/90 font-semibold text-center" style={{ flex: 1 }}>Total Cost Savings</Text>
            <InfoTip
              label="How we calculate Total Cost Savings"
              lines={[
                "your utility, environmental & time value",
                `${currency(cash)} is water and power you don't pay for`,
              ]}
            />
          </View>
          <Text className="text-white text-3xl font-extrabold" style={{ marginTop: space[1] }}>{currency(savings)}</Text>
        </View>
        <View className="flex-1 rounded-2xl items-center" style={{ backgroundColor: "#3B82F6", padding: space[4] }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text className="text-white/90 font-semibold text-center" style={{ flex: 1 }}>Real Order Price</Text>
            <InfoTip
              label="How we calculate Real Order Price"
              lines={[
                "after your utility, environmental & time value",
                ...(realPrice < 0 ? ["below zero: what you get back is worth more than the bags"] : []),
              ]}
            />
          </View>
          <Text className="text-white text-3xl font-extrabold" style={{ marginTop: space[1] }}>{currency(realPrice)}</Text>
        </View>
      </View>
      {footer}
    </View>
  );
}

export function SavingsPanel(props: SavingsPanelProps) {
  return (
    <View>
      <SavingsCard bagCount={props.bagCount} orderTotal={props.orderTotal} />

      <Card elevated className="mt-3">
        <View className="flex-row items-center">
          <View className="flex-1 flex-row items-center rounded-xl bg-navy-600 border border-navy-500 px-3 py-2.5">
            <Ionicons name="pricetag-outline" size={16} color={colors.inkFaint} />
            <TextInput
              value={props.promoCode}
              onChangeText={props.setPromoCode}
              placeholder="Add promo code"
              placeholderTextColor={colors.inkFaint}
              autoCapitalize="characters"
              style={{ flex: 1, marginLeft: 8, color: colors.ink, fontSize: 14 }}
            />
          </View>
          <Pressable onPress={props.applyPromo} className="rounded-xl bg-orange-500 px-4 py-2.5 ml-2 active:opacity-80">
            <Text className="text-white font-bold text-sm">Apply</Text>
          </Pressable>
        </View>
        {props.promoNote ? (
          <Text variant="caption" className={`mt-2 ${props.promoActive ? "text-success" : "text-danger"}`}>{props.promoNote}</Text>
        ) : null}

        {props.discount > 0 ? (
          <View className="flex-row justify-between mt-3">
            <Text variant="label" className="text-success">Applied Discount</Text>
            <Text variant="body" className="text-success">−{currency(props.discount)}</Text>
          </View>
        ) : null}

        <View className="h-px bg-navy-600 my-3" />
        <View className="flex-row justify-between items-center">
          <Text variant="heading">Estimated charge</Text>
          <Text variant="heading" className="text-orange-400">{currency(props.dueNow)}</Text>
        </View>
        <Text variant="caption" className="text-ink-muted mt-2">
          Billed after WashHQ counts the bags that go out — not when you schedule.
        </Text>
        <View className="flex-row items-center mt-3 pt-3 border-t border-navy-600/60">
          <Ionicons name="star" size={15} color={colors.orange} />
          <Text variant="caption" className="ml-2">You'll earn ~{props.pointsToEarn} Rapid Points on this order</Text>
        </View>
      </Card>
    </View>
  );
}
