import { View, Pressable, TextInput } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { colors } from "@/theme/tokens";

export interface SavingsPanelProps {
  promoCode: string;
  setPromoCode: (s: string) => void;
  applyPromo: () => void;
  promoNote: string | null;
  promoActive: boolean;
  discount: number;
  dueNow: number;
  pointsToEarn: number;
}

export function SavingsPanel(props: SavingsPanelProps) {
  return (
    <View>
      <Card elevated>
        <View className="flex-row items-center">
          <View className="flex-1 flex-row items-center rounded-xl bg-navy-600 border border-navy-500 px-3 py-2.5">
            <Ionicons name="pricetag-outline" size={16} color={colors.inkFaint} />
            <TextInput
              testID="booking-review-promo"
              value={props.promoCode}
              onChangeText={props.setPromoCode}
              placeholder="Add promo code"
              placeholderTextColor={colors.inkFaint}
              autoCapitalize="characters"
              style={{ flex: 1, marginLeft: 8, color: colors.ink, fontSize: 14 }}
            />
          </View>
          <Pressable testID="booking-review-promo-apply" onPress={props.applyPromo} className="rounded-xl bg-orange-500 px-4 py-2.5 ml-2 active:opacity-80">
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
          <Text testID="booking-review-total" variant="heading" className="text-orange-400">{currency(props.dueNow)}</Text>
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
