import { ActivityIndicator, View } from "react-native";
import { Button, Card, Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";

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
  if (status === "loading") {
    return (
      <View testID={`${testID}-loading`} accessibilityRole="progressbar" accessibilityLabel={`Loading ${what}`} className="items-center py-10">
        <ActivityIndicator color={colors.orange} />
        <Text variant="caption" className="mt-3">Loading {what}</Text>
      </View>
    );
  }
  return (
    <Card testID={`${testID}-error`} accessibilityRole="alert" className="py-6">
      <Text variant="heading" className="text-base">Couldn't load {what}</Text>
      <Text variant="caption" className="mt-1">Check your connection and try again.</Text>
      <Button title="Try again" variant="secondary" className="mt-4" testID={`${testID}-retry`} accessibilityLabel="Try again" onPress={onRetry} />
    </Card>
  );
}
