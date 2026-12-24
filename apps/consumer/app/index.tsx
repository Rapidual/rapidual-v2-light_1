import { View, ActivityIndicator } from "react-native";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** Neutral splash shown while the route guard decides where to send the user. */
export default function Index() {
  const colors = useColors();
  return (
    <View className="flex-1 items-center justify-center bg-navy-900">
      <Text variant="title" className="text-primary">
        Rapidual
      </Text>
      <ActivityIndicator color={colors.orange} className="mt-4" />
    </View>
  );
}
