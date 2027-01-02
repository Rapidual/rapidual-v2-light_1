import { useState } from "react";
import { View, Pressable, TextInput } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import type { AppliedPromo } from "@/lib/promo";

/**
 * The original web app's "Add Promo Code" link under Real Order Price.
 * Collapsed to a link; opens an input. The server checks the code and returns
 * the discount, with the same function that charges the card.
 */
export function PromoCodeEntry({
  applied,
  discountCents,
  checking = false,
  error = null,
  onApply,
  onClear,
}: {
  /** The code in effect at this bag count. */
  applied: AppliedPromo | null;
  discountCents: number;
  checking?: boolean;
  error?: string | null;
  onApply: (code: string) => Promise<boolean>;
  onClear: () => void;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const apply = async () => {
    if (checking) return;
    if (await onApply(text)) {
      setOpen(false);
      setText("");
    }
  };

  if (applied) {
    return (
      <View className="flex-row items-center justify-center mt-3">
        <Ionicons name="pricetag" size={14} color={colors.success} />
        <Text className="text-success font-semibold text-sm ml-1.5">
          {/^CR\d/.test(applied.code) ? `Your credit: −${currency(discountCents / 100)}` : `${applied.code} applied: ${applied.label} (−${currency(discountCents / 100)})`}
        </Text>
        <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel="Remove promo code" className="ml-2 items-center justify-center" style={{ minHeight: 44, minWidth: 44 }}>
          <Text className="text-ink-muted text-sm underline">Remove</Text>
        </Pressable>
      </View>
    );
  }

  if (!open && !error) {
    return (
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Add Promo Code" className="items-center mt-3 active:opacity-70" style={{ minHeight: 44, justifyContent: "center" }}>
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
            onSubmitEditing={() => void apply()}
            accessibilityLabel="Promo code"
            style={{ flex: 1, marginLeft: 8, color: colors.ink, fontSize: 14 }}
          />
        </View>
        <Pressable
          onPress={() => void apply()}
          disabled={checking}
          accessibilityRole="button"
          accessibilityState={{ disabled: checking, busy: checking }}
          style={{ minHeight: 44, justifyContent: "center" }}
          className="rounded-xl bg-orange-500 px-4 py-2.5 ml-2 active:opacity-80"
        >
          <Text className="text-on-primary font-bold text-sm">{checking ? "Checking…" : "Apply"}</Text>
        </Pressable>
      </View>
      {error ? <Text variant="caption" className="mt-2 text-danger" accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}
