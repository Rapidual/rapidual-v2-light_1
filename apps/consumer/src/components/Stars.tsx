import { Pressable, View } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useColors } from "@/theme/tokens";

export function Stars({ value, onChange, testID }: { value: number; onChange: (n: number) => void; testID: string }) {
  const colors = useColors();
  return (
    <View className="flex-row gap-2 mt-3">
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} onPress={() => { tick(); onChange(n); }} accessibilityRole="button" accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`} accessibilityState={{ selected: n <= value }} testID={`${testID}-${n}`} className="items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name={n <= value ? "star" : "star-outline"} size={36} color={n <= value ? colors.primary : colors.ink3} />
        </Pressable>
      ))}
    </View>
  );
}
