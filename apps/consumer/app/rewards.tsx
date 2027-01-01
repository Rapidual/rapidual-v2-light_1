import { useEffect } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { LoadState } from "@/components/LoadState";
import { useLoyalty } from "@/store/loyalty";
import { useGoBack } from "@/hooks/useGoBack";

/** The ledger balance and nothing else. Tiers, earning rates, and rewards have no backend. */
export default function Rewards() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  const points = useLoyalty((s) => s.points);
  const status = useLoyalty((s) => s.status);
  const hydrate = useLoyalty((s) => s.hydrate);
  useEffect(() => { void hydrate(); }, [hydrate]);

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Rapid Points</Text>
      </View>
      {points === null ? (
        <LoadState status={status === "error" ? "error" : "loading"} what="your points" testID="rewards" onRetry={() => void hydrate()} />
      ) : (
        <Card elevated className="items-center py-8" testID="rewards-balance">
          <Text variant="caption">YOUR BALANCE</Text>
          <Text variant="display" className="text-primary mt-1">{points.toLocaleString()}</Text>
          <Text variant="caption" className="mt-3 text-center">Earning and redeeming aren't open yet. They'll show here when they are.</Text>
        </Card>
      )}
    </Screen>
  );
}
