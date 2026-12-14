import { useState } from "react";
import { View, Pressable, TextInput } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@rapidual/ui";
import { LAUNDRY_PROMOS, quoteLaundryCharge, currency } from "@rapidual/utils";
import { colors } from "@/theme/tokens";

/** Normalized allow-listed code, or null. Same check the server makes when it charges. */
export function validPromo(raw: string): string | null {
  return quoteLaundryCharge(1, false, raw).promoCode;
}

export function promoLabel(code: string): string {
  const p = LAUNDRY_PROMOS[code];
  if (!p) return code;
  return p.kind === "percent" ? `${p.percent}% off your bags` : `${currency(p.cents / 100)} off your bags`;
}

/**
 * The original web app's "Add Promo Code" link under Real Order Price.
 * Collapsed to a link; opens an input. Codes are checked against the same
 * allow-list the server charges with, so a code that shows here is honored.
 */
export function PromoCodeEntry({
  applied,
  discount,
  onApply,
}: {
  applied: string | null;
  /** Dollars the applied code takes off this order. */
  discount: number;
  onApply: (code: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const apply = () => {
    const code = validPromo(text);
    if (!code) {
      setError(text.trim() ? "That code isn't valid." : "Enter a code.");
      return;
    }
    setError(null);
    setOpen(false);
    setText("");
    onApply(code);
  };

  if (applied) {
    return (
      <View className="flex-row items-center justify-center mt-3">
        <Ionicons name="pricetag" size={14} color={colors.success} />
        <Text className="text-success font-semibold text-sm ml-1.5">
          {applied} applied: {promoLabel(applied)} (−{currency(discount)})
        </Text>
        <Pressable onPress={() => onApply(null)} hitSlop={8} accessibilityRole="button" className="ml-2">
          <Text className="text-ink-muted text-sm underline">Remove</Text>
        </Pressable>
      </View>
    );
  }

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" className="items-center mt-3 active:opacity-70">
        <Text className="text-orange-400 font-semibold text-sm underline">Add Promo Code</Text>
      </Pressable>
    );
  }

  return (
    <View className="mt-3">
      <View className="flex-row items-center">
        <View className="flex-1 flex-row items-center rounded-xl bg-navy-600 border border-navy-500 px-3 py-2.5">
          <Ionicons name="pricetag-outline" size={16} color={colors.inkFaint} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Promo code"
            placeholderTextColor={colors.inkFaint}
            autoCapitalize="characters"
            autoCorrect={false}
            onSubmitEditing={apply}
            accessibilityLabel="Promo code"
            style={{ flex: 1, marginLeft: 8, color: colors.ink, fontSize: 14 }}
          />
        </View>
        <Pressable onPress={apply} accessibilityRole="button" className="rounded-xl bg-orange-500 px-4 py-2.5 ml-2 active:opacity-80">
          <Text className="text-white font-bold text-sm">Apply</Text>
        </Pressable>
      </View>
      {error ? <Text variant="caption" className="mt-2 text-danger">{error}</Text> : null}
    </View>
  );
}
