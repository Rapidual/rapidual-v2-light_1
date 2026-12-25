import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useTheme } from "@rapidual/ui";
import { todayWords } from "./today";

/** The one line that matters. Shows only while it's true. */
export function ComesToday({ by, className = "", testID = "comes-today" }: { by: string | null | undefined; className?: string; testID?: string }) {
  const { colors } = useTheme();
  if (!by) return null;
  return (
    <View className={`flex-row items-center rounded-xl bg-primary-soft px-3 py-2.5 ${className}`} testID={testID} accessible accessibilityLabel={todayWords(by)}>
      <Ionicons name="flash" size={18} color={colors.primary} />
      <Text variant="headline" className="ml-2 text-primary" style={{ flexShrink: 1 }}>{todayWords(by)}</Text>
    </View>
  );
}
