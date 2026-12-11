import { View } from "react-native";
import { Text } from "./Text";

export function Divider({ label }: { label?: string }) {
  return (
    <View className="flex-row items-center my-5">
      <View className="flex-1 h-px bg-line" />
      {label ? (
        <Text variant="eyebrow" className="mx-3">
          {label}
        </Text>
      ) : null}
      <View className="flex-1 h-px bg-line" />
    </View>
  );
}
