import { rememberNow } from "@/lib/lastHome";
import { useCallback, useState } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, Text, useTheme } from "@rapidual/ui";
import { clockLabel, pacificCivil } from "@rapidual/shared";
import { TrackMap } from "@/components/map/TrackMap";
import type { Job, JobDriver, OnDemandTerms } from "@/data/onDemand";
import { fetchPickupQuote } from "@/data/pickupQuote";
import { liveCopy, onDemandPrice, usd } from "./copy";

function nightNow(now = new Date()): boolean {
  const hour = pacificCivil(now).hour;
  return hour >= 22 || hour < 6;
}

/** Home's main action: one button, and only a live estimate. Nothing here is guessed. */
export function NowHero({ addressId, bags, terms, style }: { addressId: string; bags: number; terms: OnDemandTerms; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const [quote, setQuote] = useState<{ for: string; minutes: number | null; opensAt: string | null } | null>(null);
  useFocusEffect(useCallback(() => {
    let current = true;
    void fetchPickupQuote(addressId).then((next) => { if (current) setQuote({ for: addressId, ...next }); });
    return () => { current = false; };
  }, [addressId]));
  const count = Math.min(terms.maxBags, Math.max(terms.minBags, bags));
  const mine = quote?.for === addressId ? quote : null;
  const minutes = mine?.minutes ?? null;
  const night = nightNow() || terms.nightFeeCents > 0;
  const price = onDemandPrice(terms.minBags, terms, "scheduled");
  const detail = minutes
    ? `A driver can be there in about ${minutes} min.`
    : mine?.opensAt
      ? `Next opening ${clockLabel(mine.opensAt)}.`
      : night
        ? "We'll show a time when a driver is free. No time is guessed."
        : "A driver comes to your door.";
  const fee = terms.nightFeeCents > 0 ? ` Night fee ${usd(terms.nightFeeCents)}.` : "";
  return (
    <Card elevated style={style} testID="home-now" onLayout={(e) => rememberNow(Math.round(e.nativeEvent.layout.height))}>
      <Text variant="title2" accessibilityRole="header">{minutes ? "Laundry, picked up now" : night ? "Laundry pickup" : "Laundry, picked up now"}</Text>
      <Text variant="body" className="mt-1" testID="home-now-detail">
        {detail}{fee} From {usd(price.totalCents)}.
      </Text>
      <Button title="Pick up now" className="mt-4" testID="home-pickup-now" onPress={() => router.push({ pathname: "/pickup-now", params: { bags: String(count) } })} />
    </Card>
  );
}

/** A driver on the way, at the top of Home, with where they are once their phone reports in. */
export function ActiveHero({ job, driver, door, style }: { job: Job; driver: JobDriver | null; door: { lat: number; lng: number } | null; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { title, body } = liveCopy(job, driver);
  const at = driver?.at && door ? { driver: driver.at, door } : null;
  const detail = body;
  return (
    <Pressable testID="home-active-pickup" accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} onPress={() => router.push("/pickup-now")} className="active:opacity-90" style={style}>
      <Card elevated>
        {at ? <View className="mb-3" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><TrackMap driver={at.driver} destination={at.door} height={150} /></View> : null}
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
