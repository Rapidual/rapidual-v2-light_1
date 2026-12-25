import { useEffect } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Card, Text, useTheme } from "@rapidual/ui";
import { measuredMiles } from "@/lib/impact";
import { useImpact } from "@/store/impact";

/** Their own counts, once there are any. Miles and CO₂ join only when a route was really measured. */
export function ImpactLine({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const snapshot = useImpact((s) => s.snapshot);
  const hydrate = useImpact((s) => s.hydrate);
  useEffect(() => { void hydrate(); }, [hydrate]);
  if (!snapshot || snapshot.bagsWashed === 0) return null;
  const route = measuredMiles(snapshot);
  const parts = [
    `${snapshot.bagsWashed} ${snapshot.bagsWashed === 1 ? "bag" : "bags"} washed`,
    snapshot.storeStopsShared > 0 ? `${snapshot.storeStopsShared} store ${snapshot.storeStopsShared === 1 ? "stop" : "stops"} on the same trips` : null,
    route ? `${route.miles} miles saved` : null,
    route?.co2Kg ? `${route.co2Kg} kg of CO₂ avoided` : null,
  ].filter((p): p is string => p !== null);
  return (
    <Pressable testID="home-impact" accessibilityRole="button" accessibilityLabel={`Your impact. ${parts.join(". ")}`} onPress={() => router.push("/impact")} className="active:opacity-90" style={style}>
      <Card className="flex-row items-center">
        <Ionicons name="leaf" size={22} color={colors.primary} />
        <View className="flex-1 mx-3">
          <Text variant="headline">Your impact</Text>
          <Text variant="footnote" className="mt-0.5">{parts.join(" · ")}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
      </Card>
    </Pressable>
  );
}
