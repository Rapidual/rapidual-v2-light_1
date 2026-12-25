import { useCallback, useState } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, Text, useTheme } from "@rapidual/ui";
import { TrackMap } from "@/components/map/TrackMap";
import type { Job, JobDriver, OnDemandTerms } from "@/data/onDemand";
import { fetchPickupEta } from "@/data/pickupQuote";
import { useDelight } from "@/lib/delight";
import { liveCopy, milesAway, onDemandPrice, usd } from "./copy";

/** The top of Home where a driver can come right now: one big button, and scheduling as the quieter choice. */
export function NowHero({ addressId, bags, terms, style }: { addressId: string; bags: number; terms: OnDemandTerms; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const live = useDelight("eta");
  const [eta, setEta] = useState<{ for: string; min: number | null } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!live) return;
    let current = true;
    void fetchPickupEta(addressId).then((min) => { if (current) setEta({ for: addressId, min }); });
    return () => { current = false; };
  }, [addressId, live]));
  const count = Math.min(terms.maxBags, Math.max(terms.minBags, bags));
  const minutes = live && eta?.for === addressId ? eta.min : null;
  return (
    <Card elevated style={style} testID="home-now">
      <Text variant="title" accessibilityRole="header">Laundry, picked up now</Text>
      <Text variant="body" className="mt-1" testID="home-now-detail">
        {minutes ? `A driver can be there in about ${minutes} min.` : "A driver comes to your door."} From {usd(onDemandPrice(terms.minBags, terms, "scheduled").totalCents)}.
      </Text>
      <Button title="Pick up now" className="mt-4" testID="home-pickup-now" onPress={() => router.push({ pathname: "/pickup-now", params: { bags: String(count) } })} />
      <Button title="Schedule for later" variant="ghost" className="mt-1" testID="home-later" onPress={() => router.push("/schedule")} />
    </Card>
  );
}

/** A driver on the way, at the top of Home, with where they are once their phone reports in. */
export function ActiveHero({ job, driver, door, style }: { job: Job; driver: JobDriver | null; door: { lat: number; lng: number } | null; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { title, body } = liveCopy(job, driver);
  const at = driver?.at && door ? { driver: driver.at, door } : null;
  const detail = job.state !== "arrived" && at ? milesAway(at.driver, at.door) : body;
  return (
    <Pressable testID="home-active-pickup" accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} onPress={() => router.push("/pickup-now")} className="active:opacity-90" style={style}>
      <Card elevated>
        {at ? <View className="mb-3" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><TrackMap path={[]} driver={at.driver} destination={at.door} height={150} /></View> : null}
        <View className="flex-row items-center">
          <View className="flex-1 mr-3">
            <Text variant="heading">{title}</Text>
            <Text variant="footnote" className="mt-0.5">{detail}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.ink3} />
        </View>
      </Card>
    </Pressable>
  );
}
