import { Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useTheme } from "@rapidual/ui";
import { tick } from "@/lib/haptics";

/** One box to check. The whole row is the button. */
export function CheckRow({ on, title, onPress, testID }: { on: boolean; title: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={() => { tick(); onPress(); }} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={title} testID={testID} className="flex-row items-center py-2 active:opacity-70" style={{ minHeight: 48 }}>
      <Ionicons name={on ? "checkbox" : "square-outline"} size={26} color={on ? colors.primary : colors.ink3} />
      <Text variant="body" className="ml-3 flex-1">{title}</Text>
    </Pressable>
  );
}
