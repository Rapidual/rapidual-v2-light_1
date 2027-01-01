import { useEffect } from "react";
import { View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { Skeleton, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useBuilding } from "@/building/store";
import { EDGE_BACK } from "@/lib/swipeBack";
import { useRoles } from "@/store/roles";

/** A building's front desk. It uses the phone's light or dark setting: it runs at a counter, not in a car. */
export default function BuildingLayout() {
  const router = useRouter();
  const { colors } = useTheme();
  const theirs = useRoles((s) => s.roles.building === true), known = useRoles((s) => s.userId !== null && !s.asking), remember = useRoles((s) => s.remember);
  const status = useBuilding((s) => s.status), load = useBuilding((s) => s.load), none = useBuilding((s) => s.status === "ready" && s.list.length === 0);
  useEffect(() => {
    if (theirs) { remember("building"); void load(); }
    // An old link can point here after someone leaves the job.
    else if (known) router.replace("/(tabs)");
  }, [theirs, known, remember, router, load]);
  useEffect(() => { if (theirs && none) { remember("customer"); router.replace("/(tabs)"); } }, [theirs, none, remember, router]);
  if (!theirs || none) return <View className="flex-1 bg-bg justify-center px-4" testID="building-gate"><Skeleton label="Loading your building" /></View>;
  if (status !== "ready") return <View className="flex-1 bg-bg justify-center px-4"><LoadState status={status} what="your building" onRetry={() => { useBuilding.setState({ status: "loading" }); void load(); }} testID="building" /></View>;
  return <Stack screenOptions={{ ...EDGE_BACK, headerShown: false, contentStyle: { backgroundColor: colors.bg } }}><Stack.Screen name="(tabs)" /></Stack>;
}
