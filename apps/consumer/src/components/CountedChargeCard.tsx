import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Card, Text } from "@rapidual/ui";
import { countedChargeDetail, countedChargeTitle, type CountedCharge } from "@/data/countedCharge";
import { useColors } from "@/theme/tokens";

/** "WashHQ counted 3 bags · $15.30 charged", with one action: the receipt. */
export function CountedChargeCard({
  charge,
  onReceipt,
  onDismiss,
}: {
  charge: CountedCharge;
  onReceipt: () => void;
  onDismiss?: () => void;
}) {
  const colors = useColors();
  const title = countedChargeTitle(charge);
  const detail = countedChargeDetail(charge);
  return (
    <Card testID="counted-charge">
      <View className="flex-row items-start">
        <Ionicons name="checkmark-circle" size={22} color={colors.success} />
        <View className="flex-1 ml-3">
          <Text variant="headline">{title}</Text>
          {detail ? <Text variant="caption" className="mt-1">{detail}</Text> : null}
        </View>
        {onDismiss ? (
          <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} testID="counted-charge-close" className="ml-2 active:opacity-70">
            <Ionicons name="close" size={20} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>
      <Pressable
        onPress={onReceipt}
        accessibilityRole="button"
        accessibilityLabel={`${title}. View receipt`}
        testID="counted-charge-receipt"
        className="mt-3 items-center justify-center rounded-xl bg-navy-600 border border-navy-500 active:opacity-80"
        style={{ minHeight: 44 }}
      >
        <Text className="text-ink font-semibold">View receipt</Text>
      </Pressable>
    </Card>
  );
}
