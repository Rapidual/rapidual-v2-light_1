import { View, Pressable, Linking } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card } from "@rapidual/ui";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import type { ImpactSnapshot } from "@/data/repo";
import { useImpact } from "@/store/impact";

const EPA_URL = "https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle";

function milesCopy(snapshot: ImpactSnapshot): string {
  if (!snapshot.depotConfigured && snapshot.dualDaysPendingDistance > 0) {
    return "Miles and CO₂ wait until the WashHQ address is set. Nothing is estimated in the meantime.";
  }
  if (snapshot.milesSaved == null) {
    return "Miles saved show up after your laundry shares a route with a retail stop.";
  }
  if (snapshot.dualDaysPendingDistance > 0) {
    return `${snapshot.milesSaved} mi so far. ${snapshot.dualDaysPendingDistance} route day${snapshot.dualDaysPendingDistance === 1 ? "" : "s"} still waiting on a distance measurement.`;
  }
  return `${snapshot.milesSaved} mi · ${snapshot.co2Kg ?? 0} kg CO₂`;
}

export default function Impact() {
  const router = useRouter();
  const snapshot = useImpact((s) => s.snapshot);
  const status = useImpact((s) => s.status);
  const hydrate = useImpact((s) => s.hydrate);
  const ready = status === "ready" && snapshot != null;

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3">
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title">Your impact</Text>
      </View>
      {status === "loading" ? <Text variant="body">Loading your impact.</Text> : null}
      {status === "error" ? (
        <View accessibilityRole="alert">
          <Text variant="headline" className="text-danger">Couldn't load your impact.</Text>
          <Text variant="footnote" className="mt-1">Check your connection and try again. Your bags and orders aren't affected.</Text>
          <Pressable onPress={() => void hydrate()} accessibilityRole="button" accessibilityLabel="Try again" testID="impact-retry" className="mt-4 rounded-full bg-primary items-center justify-center" style={{ minHeight: 44 }}>
            <Text className="text-on-primary font-semibold">Try again</Text>
          </Pressable>
        </View>
      ) : null}
      {ready ? <ImpactNumbers snapshot={snapshot} /> : null}
      <HowCalculated snapshot={snapshot} />
    </Screen>
  );
}

function ImpactNumbers({ snapshot }: { snapshot: ImpactSnapshot }) {
  return (
    <View>
      <Card elevated className="items-center py-6">
        <Text variant="caption">BAGS WASHED AT WASHHQ</Text>
        <Text variant="display" className="text-success mt-1">{snapshot.bagsWashed}</Text>
        <Text variant="label" className="mt-1 text-center">
          {snapshot.ordersCounted === 0
            ? "Counted bags appear after WashHQ records a pickup."
            : `Across ${snapshot.ordersCounted} counted order${snapshot.ordersCounted === 1 ? "" : "s"}.`}
        </Text>
      </Card>

      <View className="flex-row justify-between mt-3">
        <Card className="w-[48.5%] items-center py-5">
          <Ionicons name="basket" size={22} color={colors.info} />
          <Text variant="title" className="mt-2">{snapshot.storeStopsShared}</Text>
          <Text variant="caption" className="text-center">Store stops on your routes</Text>
        </Card>
        <Card className="w-[48.5%] items-center py-5">
          <Ionicons name="swap-horizontal" size={22} color={colors.primary} />
          <Text variant="title" className="mt-2">{snapshot.dualDays}</Text>
          <Text variant="caption" className="text-center">Dual route days</Text>
        </Card>
      </View>

      <Card className="mt-3 flex-row items-start">
        <Ionicons name="navigate" size={20} color={colors.primary} />
        <Text variant="caption" className="ml-3 flex-1 leading-5">{milesCopy(snapshot)}</Text>
      </Card>
    </View>
  );
}

function HowCalculated({ snapshot }: { snapshot: ImpactSnapshot | null }) {
  const source = snapshot?.factor?.source ?? "US EPA, EPA-420-F-23-014 (June 2023)";
  const sourceUrl = snapshot?.factor?.sourceUrl || EPA_URL;
  const grams = snapshot?.factor?.value ?? 400;
  return (
    <View>
      <Card className="mt-2">
        <Text variant="heading" className="text-base">How this is calculated</Text>
        <Text variant="caption" className="mt-2 leading-5">
          Bags are the count WashHQ recorded. Store stops count store pickups on routes that also carried your laundry. Miles saved compare one combined route with the laundry stops and the retail stops driven separately, using the same stops in the same order, starting and ending at WashHQ. Your share is your completed stops divided by every completed stop that day.
        </Text>
        <Text variant="caption" className="mt-2 leading-5">
          CO₂ is those miles times {grams} g per vehicle mile ({source}). Water and energy at WashHQ are not shown.
        </Text>
        <Pressable onPress={() => void Linking.openURL(sourceUrl)} accessibilityRole="link" accessibilityLabel="EPA source" testID="impact-epa" className="mt-3">
          <Text className="text-info text-sm">EPA source</Text>
        </Pressable>
      </Card>
    </View>
  );
}
