import { View, Pressable, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text } from "@rapidual/ui";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { RETAILER_LOGOS } from "@/data/retailerLogos";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";

/** Every tile opens the store's own site. No account is linked, so none is shown as linked. */
export default function LinkAccounts() {
  const router = useRouter();
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Stores</Text>
      </View>
      <Text variant="label" className="mt-2 leading-6">Tap a store to shop on its own site. Linking your store accounts isn't open yet.</Text>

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
            <View className="w-full aspect-square rounded-2xl items-center justify-center border p-1.5" style={{ backgroundColor: "#FFFFFF", borderColor: `${p.accent}55` }}>
              {RETAILER_LOGOS[p.id] ? (
                <Image source={RETAILER_LOGOS[p.id]!} resizeMode="contain" style={{ width: "100%", height: "100%" }} />
              ) : (
                <Text className="font-extrabold text-base" style={{ color: p.accent }}>{p.id === "ulta" ? "ULTA" : p.short}</Text>
              )}
            </View>
            <Text variant="caption" className="mt-1.5 text-center" numberOfLines={1}>{p.available ? p.name : "Soon"}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
