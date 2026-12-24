import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { RetailMark } from "@/components/retail/RetailLinkCard";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";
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

      <View className="flex-row flex-wrap justify-between mt-5">
        {RETAIL_PARTNERS.map((p) => (
          <Pressable
            key={p.id}
            disabled={!p.available}
            onPress={() => void openRetailerSite(p.id)}
            accessibilityRole="button"
            accessibilityLabel={p.available ? p.name : `${p.name}, coming soon`}
            accessibilityHint={retailerSiteHint(p.id)}
            className="w-[23%] items-center mb-4 active:opacity-80"
            style={{ opacity: p.available ? 1 : 0.4 }}
          >
            <View className="w-full aspect-square rounded-2xl items-center justify-center border p-1" style={{ backgroundColor: "#FFFFFF", borderColor: `${p.accent}55` }}>
              <RetailMark partner={p} />
            </View>
            <Text variant="caption" className="mt-1.5 text-center" numberOfLines={1}>{p.available ? p.name : "Soon"}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
