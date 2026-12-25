import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { RetailLogoTile } from "@/components/retail/RetailLinkCard";
import { openRetailerSite } from "@/lib/retailerSites";
import { useGoBack } from "@/hooks/useGoBack";

/** Every tile opens the store's own site. No account is linked, so none is shown as linked. */
export default function LinkAccounts() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/marketplace");
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Stores</Text>
      </View>
      <Text variant="label" className="mt-2 leading-6">Each store opens on its own site, with its own delivery.</Text>

      <View className="flex-row flex-wrap mt-5">
        {RETAIL_PARTNERS.filter((p) => p.available).map((p, i) => (
          <RetailLogoTile key={p.id} partner={p} onPress={() => void openRetailerSite(p.id)} style={{ marginRight: i % 4 === 3 ? 0 : "2.66%" }} />
        ))}
      </View>
    </Screen>
  );
}
