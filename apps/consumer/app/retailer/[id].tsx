import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@rapidual/ui";
import { useLocalSearchParams, useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";
import { openRetailerSite, retailerSite, retailerSiteHint } from "@/lib/retailerSites";

/** Deep links leave the app. The sample catalog is not shown. */
export default function Retailer() {
  const router = useRouter();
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
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="heading" className="ml-2 flex-1">{partner?.name ?? "Store"}</Text>
      </View>
      <Text variant="body" className="px-5">
        {partner && site ? retailerSiteHint(partner.id) : "This store isn't available in the app."}
      </Text>
    </SafeAreaView>
  );
}
