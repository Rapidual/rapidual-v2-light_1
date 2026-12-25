import { useEffect } from "react";
import { View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { useTheme, Skeleton } from "@rapidual/ui";
import { usePartner } from "@/partner/store";
import { useRoles } from "@/store/roles";

/** The store's side. It uses the phone's light or dark setting, like the customer app: it runs on a counter, not in a car. */
export default function PartnerLayout() {
  const router = useRouter();
  const { colors } = useTheme();
  const partner = useRoles((s) => s.roles.partner === true);
  const known = useRoles((s) => s.userId !== null);
  const remember = useRoles((s) => s.remember);
  useEffect(() => {
    if (partner) remember("partner");
    // An old link or notification can point here after someone leaves a store.
    else if (known) router.replace("/(tabs)");
  }, [partner, known, remember, router]);
  // A notification can open any of these screens first, so the store loads here and not on one of them.
  const load = usePartner((s) => s.load);
  useEffect(() => { if (partner && usePartner.getState().partner === null) void load(); }, [partner, load]);
  if (!partner) return <View className="flex-1 bg-bg justify-center px-4" testID="partner-gate"><Skeleton label="Loading your store" /></View>;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="store-edit" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="store-upload" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="store-pay" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="stock-scan" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="product-edit" options={{ animation: "slide_from_right" }} />
    </Stack>
  );
}
