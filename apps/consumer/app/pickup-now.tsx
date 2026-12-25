import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { Address } from "@rapidual/shared";
import { EmptyState, Text, useTheme } from "@rapidual/ui";
import { canBookAddress } from "@/components/booking/model";
import { LoadState } from "@/components/LoadState";
import { closedText } from "@/components/onDemand/copy";
import { LivePickup } from "@/components/onDemand/LivePickup";
import { OrderForm } from "@/components/onDemand/OrderForm";
import { WAITING } from "@/data/onDemand";
import { useGoBack } from "@/hooks/useGoBack";
import { useActiveJob, useOnDemandStatus } from "@/hooks/useOnDemand";
import { fetchAddresses } from "@/lib/addresses";
import { defaultSavedAddress } from "@/lib/homeAddress";
import { parseBagCount } from "@/lib/scheduleParams";

/** "Pick up now", from the price to the driver at the door. After that, the order's own tracking takes over. */
export default function PickupNow() {
  const router = useRouter();
  const goBack = useGoBack("/(tabs)");
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ bags?: string | string[] }>();
  const { job, driver, failed, refresh, forget } = useActiveJob();
  const [addresses, setAddresses] = useState<Address[] | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(null);
  const loadAddresses = useCallback(() => { void fetchAddresses().then(setAddresses); }, []);
  // Also after adding one and coming back.
  useFocusEffect(loadAddresses);
  const address = addresses ? addresses.find((a) => a.id === chosen) ?? defaultSavedAddress(addresses) : null;
  const { status, refresh: refreshStatus } = useOnDemandStatus(address && !job ? address.id : null);

  // The driver has the bags. Everything from here is on the order.
  const orderId = job && !WAITING.includes(job.state) && !["canceled", "expired"].includes(job.state) ? job.orderId : null;
  useEffect(() => { if (orderId) router.replace(`/track?id=${orderId}`); }, [orderId, router]);

  const waitingOn = job === undefined ? (failed ? "error" : "loading") : !job && (addresses === undefined || (address && !status)) ? "loading" : !job && addresses === null ? "error" : null;
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <View className="flex-row items-center px-5 py-2" style={{ minHeight: 52 }}>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Close" testID="now-close" hitSlop={12}>
          <Ionicons name="close" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title2" className="ml-3 flex-1">{job ? "Your pickup" : "Pick up now"}</Text>
      </View>
      {waitingOn || orderId ? (
        <View className="px-5"><LoadState status={waitingOn ?? "loading"} what="your pickup" onRetry={() => { void refresh(); loadAddresses(); }} testID="now" /></View>
      ) : job ? (
        <LivePickup job={job} driver={driver} address={addresses?.find((a) => a.id === job.addressId) ?? null} stale={failed} onChange={refresh} onStartOver={forget} />
      ) : !address || !canBookAddress(address) ? (
        <View className="px-5"><EmptyState testID="now-no-address" icon={<Ionicons name="location-outline" size={32} color={colors.ink3} />} title="Where should we come?" body="Add your address, and we'll check that a driver can reach you." action={{ label: "Add an address", onPress: () => router.push("/address/search") }} /></View>
      ) : status && !status.open ? (
        <View className="px-5"><EmptyState testID="now-closed" icon={<Ionicons name="moon-outline" size={32} color={colors.ink3} />} title="Not right now" body={closedText(status)} action={{ label: "Schedule a pickup", onPress: () => router.replace("/schedule"), testID: "now-closed-schedule" }} /></View>
      ) : status?.open ? (
        <OrderForm
          addresses={addresses ?? []} address={address} onAddress={setChosen} terms={status.terms}
          initialBags={parseBagCount(params.bags) ?? status.terms.minBags} onHeld={() => void refresh()} onRefused={() => { void refreshStatus(); void refresh(); }}
        />
      ) : null}
    </SafeAreaView>
  );
}
