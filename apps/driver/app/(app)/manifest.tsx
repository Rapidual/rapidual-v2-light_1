import { useEffect, useMemo, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, Card, Badge } from "@rapidual/ui";
import { daysOfWeek, isRetailKind, timeOfDay } from "@rapidual/utils";
import type { ManifestStop } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { useManifest } from "@/store/manifest";
import { signOut } from "@/lib/auth";
import { DeskBar } from "@/components/DeskBar";
import { ManifestMap } from "@/components/map/ManifestMap";
import { planFullDay, planRemaining } from "@/lib/optimize";
import { useDriverBroadcast } from "@/lib/broadcast";
import { useDriverPosition, startBackgroundLocation, stopBackgroundLocation } from "@/lib/location";
import { hasCoords } from "@/lib/coords";
import { loadWashHq, type WashHqLoad } from "@/data/depot";

const PARCEL_BLUE = "#85B7EB";

function meta(s: ManifestStop) {
  const bags = s.bagCount ?? 0;
  const parcels = s.parcelCount ?? 1;
  if (s.kind === "retail_store_pickup") {
    return { icon: "storefront" as const, color: PARCEL_BLUE, text: `Store pickup · ${s.partner ?? "Retail"} · ${parcels}` };
  }
  if (s.kind === "parcel" || s.kind === "retail_dropoff") {
    return { icon: "cube" as const, color: PARCEL_BLUE, text: `Retail drop-off · ${parcels} parcel${parcels === 1 ? "" : "s"}` };
  }
  const returning = s.kind === "redeliver" || s.kind === "laundry_return";
  const icon = returning ? ("home" as const) : ("briefcase" as const);
  const verb = returning ? "Laundry return" : "Laundry pickup";
  return { icon, color: returning ? "#FF8552" : colors.orange, text: `${verb} · ${bags} bag${bags === 1 ? "" : "s"}` };
}

export default function Manifest() {
  const router = useRouter();
  const manifest = useManifest((s) => s.manifest);
  const hydrate = useManifest((s) => s.hydrate);
  const setDesk = useManifest((s) => s.setDesk);
  useEffect(() => { setDesk("driver"); }, [setDesk]);
  const loadError = useManifest((s) => s.error);
  useEffect(() => { void hydrate(); }, [hydrate]);
  const stops = manifest.stops;

  const done = stops.filter((s) => s.status === "done").length;
  const laundry = stops.filter((s) => !isRetailKind(s.kind)).length;
  const parcels = stops.filter((s) => isRetailKind(s.kind)).length;

  const active = stops.find((s) => s.status === "active");
  const geocoded = stops.filter(hasCoords);
  const livePos = useDriverPosition();
  const [depot, setDepot] = useState<WashHqLoad | null>(null);
  useEffect(() => {
    void loadWashHq().then(setDepot);
  }, []);
  const depotPoint = depot?.status === "ready" ? depot.point : null;
  const [sharing, setSharing] = useState(false);

  const toggleSharing = async () => {
    if (sharing) {
      await stopBackgroundLocation();
      setSharing(false);
    } else {
      const ok = await startBackgroundLocation(manifest.routeId);
      setSharing(ok);
    }
  };

  const day = useMemo(() => planFullDay(manifest, depotPoint), [manifest, depotPoint]);
  const remaining = useMemo(() => planRemaining(manifest, livePos), [manifest, livePos]);
  const finishIso = remaining ? new Date(Date.now() + remaining.durationMinutes * 60_000).toISOString() : null;

  // Publish live location so the customer's tracking screen moves in real time.
  useDriverBroadcast(
    manifest.routeId,
    livePos
      ? { lat: livePos.lat, lng: livePos.lng, etaMinutes: remaining?.durationMinutes ?? 0, stage: active?.stage }
      : null,
  );

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-8" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center justify-between pt-2 pb-4">
          <View>
            <View className="flex-row items-center gap-2">
              <View className="bg-orange-500 px-2 py-0.5 rounded-full">
                <Text className="text-navy-900 text-[10px] font-bold">DRIVER</Text>
              </View>
              <Text variant="label">Today · {daysOfWeek[manifest.serviceDay]}</Text>
            </View>
            <Text variant="title" className="mt-1">{manifest.routeName}</Text>
          </View>
          <View className="flex-row gap-2">
            <Pressable onPress={() => router.push("/(app)/earnings")} className="w-10 h-10 rounded-full bg-navy-700 border border-navy-600 items-center justify-center">
              <Ionicons name="cash-outline" size={20} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => router.push("/(app)/dispatch")} className="w-10 h-10 rounded-full bg-navy-700 border border-navy-600 items-center justify-center">
              <Ionicons name="grid-outline" size={20} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => signOut()} className="w-10 h-10 rounded-full bg-navy-700 border border-navy-600 items-center justify-center">
              <Ionicons name="log-out-outline" size={20} color={colors.ink} />
            </Pressable>
          </View>
        </View>

        <DeskBar current="driver" />
        {loadError ? <Text className="text-danger mb-3">{loadError}</Text> : null}
        {depot && depot.status !== "ready" ? (
          <Card testID="washhq-address-missing" accessibilityLabel="WashHQ address not set" className="mb-4">
            <Text variant="heading">WashHQ address not set</Text>
            <Text variant="caption" className="mt-2">
              {depot.status === "error" ? depot.message : "Route miles stay hidden until the WashHQ address has coordinates."}
            </Text>
          </Card>
        ) : null}
        {geocoded.length === 0 ? (
          <Card className="mb-4">
            <Text variant="heading">{stops.length === 0 ? "No stops assigned today" : "No mapped stops"}</Text>
            <Text variant="caption" className="mt-2">
              {stops.length === 0
                ? "An admin places laundry pickups, returns, store pickups, and drop-offs on your route."
                : "These stops don't have coordinates yet."}
            </Text>
          </Card>
        ) : (
          <ManifestMap stops={geocoded} driver={livePos} height={210} />
        )}

        <Card elevated className="mt-4">
          <View className="flex-row items-center justify-between">
            <Text variant="label">{manifest.driver.vehicle} · {manifest.driver.name}</Text>
            <Text variant="body" className="font-medium">{done} of {stops.length} stops</Text>
          </View>
          <View className="h-1.5 rounded-full bg-navy-900 mt-3 overflow-hidden">
            <View className="h-full bg-orange-500 rounded-full" style={{ width: `${stops.length ? (done / stops.length) * 100 : 0}%` }} />
          </View>
          <View className="flex-row gap-5 mt-3">
            <Text variant="caption"><Text className="text-orange-400 text-base font-medium">{laundry}</Text> laundry</Text>
            <Text variant="caption"><Text className="text-base font-medium" style={{ color: PARCEL_BLUE }}>{parcels}</Text> parcels</Text>
            <View className="ml-auto">
              <Text variant="caption"><Text className="text-success text-base font-medium">{day ? Math.round(day.fill * 100) : "—"}%</Text> loaded</Text>
            </View>
          </View>
          <Pressable
            testID="go-live"
            onPress={toggleSharing}
            className={`flex-row items-center justify-center rounded-xl py-3 mt-4 active:opacity-80 ${sharing ? "bg-navy-600 border border-navy-500" : "bg-orange-500"}`}
          >
            <Ionicons name={sharing ? "radio" : "navigate"} size={18} color={sharing ? colors.orange : colors.navy900} />
            <Text className={`font-semibold ml-2 ${sharing ? "text-ink" : "text-navy-900"}`}>
              {sharing ? "Sharing live location" : "Go live · share location"}
            </Text>
          </Pressable>
        </Card>

        <Text variant="heading" className="mt-6 mb-3">Route optimization</Text>
        {day ? <Card elevated>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <Ionicons name="git-branch" size={18} color={colors.orange} />
              <Text variant="heading" className="text-base ml-2">Sequenced · {day.distanceMiles} mi</Text>
            </View>
            <Badge label={day.feasible ? "On capacity" : "Over capacity"} tone={day.feasible ? "success" : "warning"} />
          </View>
          <View className="flex-row mt-4">
            <View className="flex-1">
              <Text variant="caption">REMAINING</Text>
              <Text variant="heading" className="mt-0.5">{remaining ? `${remaining.distanceMiles} mi` : "—"}</Text>
            </View>
            <View className="flex-1">
              <Text variant="caption">EST. FINISH</Text>
              <Text variant="heading" className="mt-0.5">{finishIso ? timeOfDay(finishIso) : "—"}</Text>
            </View>
            <View className="flex-1">
              <Text variant="caption">PEAK LOAD</Text>
              <Text variant="heading" className="mt-0.5">{day.peakLoad}/{day.capacity}</Text>
            </View>
          </View>
          <View className="flex-row items-center mt-4 pt-3 border-t border-navy-600/60">
            <Ionicons name="swap-horizontal" size={16} color={colors.orange} />
            <Text variant="label" className="ml-2 flex-1">Loaded both directions</Text>
            <Text variant="body" className="text-orange-400 font-medium">{Math.round(day.loadedLegRatio * 100)}%</Text>
          </View>
        </Card> : (
          <Card>
            <Text variant="heading" className="text-base">Route distance isn't available</Text>
            <Text variant="caption" className="mt-2">Miles stay hidden until WashHQ and every stop have coordinates.</Text>
          </Card>
        )}

        <Text variant="heading" className="mt-6 mb-3">Stops</Text>
        <View className="gap-2.5">
          {stops.map((s) => {
            const m = meta(s);
            const isDone = s.status === "done";
            const isActive = s.status === "active";
            return (
              <Pressable key={s.id} testID={`stop-card-${s.id}`} onPress={() => router.push(`/(app)/stop/${s.id}`)}>
                <Card className={isActive ? "border-orange-500" : ""} style={{ opacity: isDone ? 0.5 : 1 }}>
                  <View className="flex-row items-center">
                    <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${m.color}26` }}>
                      <Ionicons name={m.icon} size={19} color={m.color} />
                    </View>
                    <View className="flex-1 ml-3">
                      <Text variant="heading" className="text-sm">{m.text}</Text>
                      <Text variant="caption" className="mt-0.5">{s.customerName} · {s.address}</Text>
                    </View>
                    {s.exception ? (
                      <Ionicons name="warning" size={22} color={colors.orange} />
                    ) : isDone ? (
                      <Ionicons name="checkmark-circle" size={22} color={colors.success} />
                    ) : isActive ? (
                      <View className="bg-orange-500 px-3 py-1 rounded-full"><Text className="text-navy-900 text-xs font-bold">Next</Text></View>
                    ) : (
                      <Text variant="caption">#{s.seq}</Text>
                    )}
                  </View>
                </Card>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
