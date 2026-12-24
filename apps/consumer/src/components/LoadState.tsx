import { ActivityIndicator, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { EmptyState, Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** The loading and error states every list on the app shares. */
export function LoadState({
  status,
  what,
  onRetry,
  testID,
}: {
  status: "loading" | "error";
  /** Plural noun, as in "your orders". */
  what: string;
  onRetry: () => void;
  testID: string;
}) {
  const colors = useColors();
  if (status === "loading") {
    return (
      <View testID={`${testID}-loading`} accessibilityRole="progressbar" accessibilityLabel={`Loading ${what}`} className="items-center py-10">
        <ActivityIndicator color={colors.orange} />
        <Text variant="caption" className="mt-3">Loading {what}</Text>
      </View>
    );
  }
  return (
    <EmptyState
      testID={`${testID}-error`}
      tone="problem"
      icon={<Ionicons name="cloud-offline-outline" size={32} color={colors.ink3} />}
      title={`Couldn't load ${what}`}
      body="Check your connection and try again."
      action={{ label: "Try again", onPress: onRetry, testID: `${testID}-retry` }}
    />
  );
}
