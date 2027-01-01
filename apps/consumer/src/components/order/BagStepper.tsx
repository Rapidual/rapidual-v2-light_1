import { View, Pressable } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/**
 * The bag picker from the original Rapidual web app: a minus button, a big
 * bordered tile with the count and "bag"/"bags", and a plus button.
 * Never goes below one bag, or below `min` when there's a higher one.
 */
export function BagStepper({ bags, onChange, min = 1, max }: { bags: number; onChange: (next: number) => void; min?: number; max?: number }) {
  const colors = useColors();
  const atMin = bags <= min;
  const atMax = max !== undefined && bags >= max;
  return (
    <View className="flex-row items-center justify-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Remove a bag"
        disabled={atMin}
        onPress={() => { tick(); onChange(Math.max(min, bags - 1)); }}
        hitSlop={8}
        className={`w-11 h-11 rounded-xl bg-navy-600 border border-navy-500 items-center justify-center active:opacity-80 ${atMin ? "opacity-40" : ""}`}
      >
        <Ionicons name="remove" size={22} color={colors.ink} />
      </Pressable>
      <View
        accessibilityLabel={`${bags} ${bags === 1 ? "bag" : "bags"}`}
        className="mx-5 min-w-[80px] px-4 py-2 rounded-2xl border-2 border-success bg-success/5 items-center"
      >
        <Text className="text-success text-3xl font-extrabold">{bags}</Text>
        <Text className="text-success text-xs font-semibold">{bags === 1 ? "bag" : "bags"}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add a bag"
        disabled={atMax}
        onPress={() => { tick(); onChange(bags + 1); }}
        hitSlop={8}
        className={`w-11 h-11 rounded-xl bg-navy-600 border border-navy-500 items-center justify-center active:opacity-80 ${atMax ? "opacity-40" : ""}`}
      >
        <Ionicons name="add" size={22} color={colors.ink} />
      </Pressable>
    </View>
  );
}
