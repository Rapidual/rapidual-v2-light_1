import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card } from "@rapidual/ui";
import { Redirect } from "expo-router";
import { FEATURES } from "@/lib/features";
import { useColors } from "@/theme/tokens";
import { useGoBack } from "@/hooks/useGoBack";

/**
 * No code, count, or credit is shown: nothing on the server issues a referral
 * code or applies its credit yet, so any value here would be made up.
 */
export default function Refer() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  // Nothing links here while referrals are closed. An old link goes Home.
  if (!FEATURES.referrals) return <Redirect href="/(tabs)" />;
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Refer friends</Text>
      </View>
      <Card elevated className="items-center py-8" testID="refer-empty">
        <View className="w-14 h-14 rounded-full bg-primary/15 items-center justify-center">
          <Ionicons name="gift" size={28} color={colors.orange} />
        </View>
        <Text variant="heading" className="mt-3 text-center">Referrals aren't open yet</Text>
        <Text variant="caption" className="mt-1 text-center">Your code will show here when friends can use it.</Text>
      </Card>
    </Screen>
  );
}
