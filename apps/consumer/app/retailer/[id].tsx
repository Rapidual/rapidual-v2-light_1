import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, EmptyState } from "@rapidual/ui";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useColors } from "@/theme/tokens";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { openRetailerSite, retailerSite, retailerSiteHint } from "@/lib/retailerSites";
import { useGoBack } from "@/hooks/useGoBack";

/** Deep links leave the app for the store's own site. */
export default function Retailer() {
  const colors = useColors();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { id } = useLocalSearchParams<{ id: string }>();
  const partner = RETAIL_PARTNERS.find((p) => p.id === id);
  const site = partner ? retailerSite(partner.id) : null;

  useEffect(() => {
    if (!partner || !site) return;
    void openRetailerSite(partner.id);
  }, [partner, site]);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="flex-row items-center px-5 py-3">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="heading" className="ml-2 flex-1">{partner?.name ?? "Store"}</Text>
      </View>
      <View className="px-5">
        {partner && site ? (
          <EmptyState
            testID="retailer-open"
            title={`${partner.name} opens on its own site`}
            body={retailerSiteHint(partner.id)}
            action={{ label: `Open ${partner.name}`, onPress: () => void openRetailerSite(partner.id), testID: "retailer-open-site" }}
            secondary={{ label: "See all stores", onPress: () => router.replace("/(tabs)/marketplace") }}
          />
        ) : (
          <EmptyState
            testID="retailer-missing"
            title="This store isn't in the app"
            action={{ label: "See all stores", onPress: () => router.replace("/(tabs)/marketplace"), testID: "retailer-all" }}
          />
        )}
      </View>
    </SafeAreaView>
  );
}
