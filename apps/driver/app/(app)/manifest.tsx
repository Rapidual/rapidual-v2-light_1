import { useEffect, useMemo, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, Card, Badge } from "@rapidual/ui";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { daysOfWeek, isRetailKind, openRouteIdsForDriver, timeOfDay } from "@rapidual/utils";
import type { ManifestStop } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { useManifest } from "@/store/manifest";
import { signOut } from "@/lib/auth";
import { DeskBar } from "@/components/DeskBar";
import { ManifestMap } from "@/components/map/ManifestMap";
import { hasCoords } from "@/components/map/projection";
import { OUTSIDE_SERVICE_AREA, UnverifiedLocation } from "@/components/UnverifiedLocation";
import { planFullDay, planRemaining } from "@/lib/optimize";
import { useDriverBroadcast } from "@/lib/broadcast";
import { useDriverPosition, setActiveRoutes, startBackgroundLocation, stopBackgroundLocation } from "@/lib/location";
import { ocToday } from "@/lib/ocDate";
import { classifyDepot, loadWashHq, type WashHqLoad } from "@/data/depot";

const PARCEL_BLUE = "#85B7EB";

function LoadMark({ letter, shape }: { letter: "L" | "S" | "D"; shape: "circle" | "square" | "diamond" }) {
  const frame = {
    width: 28,
    height: 28,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  if (shape === "diamond") {
    return (
      <View accessibilityElementsHidden style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <View style={[frame, { transform: [{ rotate: "45deg" }] }]}>
          <Text style={{ color: colors.primary, fontWeight: "700", transform: [{ rotate: "-45deg" }] }}>{letter}</Text>
        </View>
      </View>
    );
  }
  return (
    <View accessibilityElementsHidden style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
      <View style={[frame, { borderRadius: shape === "circle" ? 14 : 8 }]}>
        <Text style={{ color: colors.primary, fontWeight: "700" }}>{letter}</Text>
      </View>
    </View>
  );
}

function meta(s: ManifestStop) {
  const bags = s.bagCount ?? 0;
  const parcels = s.parcelCount ?? 1;
  if (s.kind === "retail_store_pickup") {
    return { letter: "S" as const, shape: "square" as const, text: `Store pickup · ${s.partner ?? "Retail"} · ${parcels}` };
  }
  if (s.kind === "parcel" || s.kind === "retail_dropoff") {
    return { letter: "D" as const, shape: "diamond" as const, text: `Retail drop-off · ${parcels} parcel${parcels === 1 ? "" : "s"}` };
  }
  const returning = s.kind === "redeliver" || s.kind === "laundry_return";
  const verb = returning ? "Laundry return" : "Laundry pickup";
  return { letter: "L" as const, shape: "circle" as const, text: `${verb} · ${bags} bag${bags === 1 ? "" : "s"}` };
}

export default function Manifest() {
  const router = useRouter();
  const manifest = useManifest((s) => s.manifest);
  const world = useManifest((s) => s.world);
  const userId = useManifest((s) => s.userId);
  const hydrate = useManifest((s) => s.hydrate);
  const setDesk = useManifest((s) => s.setDesk);
  useEffect(() => { setDesk("driver"); }, [setDesk]);
  const loadError = useManifest((s) => s.error);
  useEffect(() => { void hydrate(); }, [hydrate]);
  const stops = manifest.stops;

  const done = stops.filter((s) => s.status === "done").length;
  const laundry = stops.filter((s) => !isRetailKind(s.kind)).length;
  const parcels = stops.filter((s) => isRetailKind(s.kind)).length;

  const located = stops.filter(hasCoords);
  const livePos = useDriverPosition();
  const liveFix = livePos && isRoutableCoordinate(livePos.lat, livePos.lng) ? livePos : null;
  const [depot, setDepot] = useState<WashHqLoad | null>(null);
  useEffect(() => {
    void loadWashHq().then(setDepot);
  }, []);
  const reported = depot?.status === "ready" || depot?.status === "outside" ? depot.point : null;
  const depotClass = depot?.status === "outside"
    ? "outside"
    : reported
      ? classifyDepot(reported.lat, reported.lng)
      : "unset";
  const depotPoint = depot?.status === "ready" && depotClass === "ready" && reported ? reported : null;
  const [sharing, setSharing] = useState(false);
  const routeIds = useMemo(
    () => openRouteIdsForDriver(world.stops, userId, ocToday()),
    [world.stops, userId],
  );

  const toggleSharing = async () => {
    if (sharing) {
      await stopBackgroundLocation();
      setSharing(false);
    } else {
      const ok = await startBackgroundLocation(routeIds);
      setSharing(ok);
    }
  };

  useEffect(() => {
    if (sharing) setActiveRoutes(routeIds);
  }, [sharing, routeIds]);

  const day = useMemo(() => planFullDay(manifest, depotPoint, liveFix), [manifest, depotPoint, liveFix]);
  const offRoute = useMemo(() => {
    const ids = new Set<string>();
    for (const row of day?.excluded ?? []) ids.add(row.id);
    const byOrder = new Map<string, ManifestStop[]>();
    for (const stop of stops) {
      if (stop.kind !== "retail_store_pickup" && stop.kind !== "retail_dropoff") continue;
      if (!stop.orderId) continue;
      const legs = byOrder.get(stop.orderId) ?? [];
      legs.push(stop);
      byOrder.set(stop.orderId, legs);
    }
    for (const legs of byOrder.values()) {
      if (!legs.some((leg) => ids.has(leg.id))) continue;
      for (const leg of legs) ids.add(leg.id);
    }
    return ids;
  }, [day, stops]);
  const orderedStops = useMemo(() => {
    if (!day?.sequence) return stops;
    const byId = new Map(stops.map((s) => [s.id, s]));
    const seen = new Set<string>();
    const ordered: ManifestStop[] = [];
    for (const stop of day.sequence) {
      if (offRoute.has(stop.id)) continue;
      const row = byId.get(stop.id);
      if (!row || seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push(row);
    }
    const rest = stops.filter((row) => !seen.has(row.id));
    const insideHeld = rest.filter((row) => offRoute.has(row.id) && hasCoords(row));
    const external = rest.filter((row) => !(offRoute.has(row.id) && hasCoords(row)));
    return [...ordered, ...insideHeld, ...external];
  }, [day, offRoute, stops]);
  const onRouteLocated = located.filter((stop) => !offRoute.has(stop.id));
  const lastOnRoute = [...onRouteLocated].reverse().find((stop) => stop.status === "done");
  const activeOnRoute = onRouteLocated.find((stop) => stop.status === "active") ?? onRouteLocated[0];
  const simulatedOnRoute = lastOnRoute && activeOnRoute && lastOnRoute.id !== activeOnRoute.id
    ? { lat: (activeOnRoute.lat + lastOnRoute.lat) / 2, lng: (activeOnRoute.lng + lastOnRoute.lng) / 2 }
    : activeOnRoute ?? null;
  const publishAt = liveFix ?? simulatedOnRoute;
  const remaining = useMemo(() => planRemaining(manifest, liveFix), [manifest, liveFix]);
  const measuredMinutes = remaining?.durationMinutes;
  const finishIso = measuredMinutes == null
    ? null
    : new Date(Date.now() + measuredMinutes * 60_000).toISOString();
  const showMiles = day != null
    && day.depot != null
    && day.distanceMiles != null
    && day.durationMinutes != null
    && !day.depotLegsUnmeasured;

  // Publish a real fix or a midpoint of stops still on the route. An unmeasured duration is not sent as 0.
  useDriverBroadcast(routeIds, publishAt && measuredMinutes != null ? {
    lat: publishAt.lat,
    lng: publishAt.lng,
    etaMinutes: measuredMinutes,
    stage: onRouteLocated.find((stop) => stop.status === "active")?.stage,
  } : null);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-8" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center justify-between pt-2 pb-4">
          <View>
            <View className="flex-row items-center gap-2">
              <View className="bg-primary px-2 py-0.5 rounded-full">
                <Text className="text-on-primary text-[10px] font-bold">DRIVER</Text>
              </View>
              <Text variant="label">Today · {daysOfWeek[manifest.serviceDay]}</Text>
            </View>
            <Text variant="title" className="mt-1">{manifest.routeName}</Text>
          </View>
          <View className="flex-row gap-2">
            <Pressable
              testID="earnings-entry"
              accessibilityRole="button"
              accessibilityLabel="Earnings"
              onPress={() => router.push("/(app)/earnings")}
              style={{ minWidth: 56, minHeight: 56 }}
              className="w-14 h-14 rounded-full bg-surface border border-line items-center justify-center"
            >
              <Ionicons name="cash-outline" size={22} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => router.push("/(app)/dispatch")} accessibilityRole="button" accessibilityLabel="Dispatch" testID="driver-dispatch" className="w-14 h-14 rounded-full bg-surface border border-line items-center justify-center">
              <Ionicons name="grid-outline" size={22} color={colors.ink} />
            </Pressable>
            <Pressable
              testID="account-entry"
              accessibilityRole="button"
              accessibilityLabel="Account"
              onPress={() => router.push("/(app)/account")}
              style={{ minWidth: 44, minHeight: 44 }}
              className="w-14 h-14 rounded-full bg-surface border border-line items-center justify-center"
            >
              <Ionicons name="person-outline" size={22} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => signOut()} accessibilityRole="button" accessibilityLabel="Sign out" testID="driver-sign-out" className="w-14 h-14 rounded-full bg-surface border border-line items-center justify-center">
              <Ionicons name="log-out-outline" size={22} color={colors.ink} />
            </Pressable>
          </View>
        </View>

        <DeskBar current="driver" />
        {loadError ? <Text className="text-danger mb-3">{loadError}</Text> : null}
        {depot && depotPoint == null ? (
          <Card
            testID="washhq-address-missing"
            accessibilityLabel={depotClass === "outside" ? "WashHQ is outside the service area" : "WashHQ address not set"}
            className="mb-4"
          >
            <Text variant="heading">{depotClass === "outside" ? "WashHQ is outside the service area" : "WashHQ address not set"}</Text>
            <Text variant="caption" className="mt-2">
              {depot.status === "error"
                ? depot.message
                : depotClass === "outside"
                  ? "Route miles stay hidden until WashHQ is inside the Orange County service area."
                  : "Route miles stay hidden until the WashHQ address has coordinates."}
            </Text>
          </Card>
        ) : null}
        {stops.length === 0 ? (
          <Card className="mb-4">
            <Text variant="heading">No stops assigned today</Text>
            <Text variant="caption" className="mt-2">An admin places laundry pickups, returns, store pickups, and drop-offs on your route.</Text>
          </Card>
        ) : publishAt ? (
          <ManifestMap stops={orderedStops.filter((stop) => !offRoute.has(stop.id))} driver={publishAt} height={210} />
        ) : (
          <Card className="mb-4" testID="address-only-route">
            <Text variant="heading">No map pin yet</Text>
            <Text variant="caption" className="mt-2">These stops have an address and no coordinates, so they stay off the map.</Text>
            {orderedStops.map((s) => (
              <Text key={s.id} variant="caption" className="mt-2">{s.customerName} · {s.address}</Text>
            ))}
          </Card>
        )}

        <Card elevated className="mt-4">
          <View className="flex-row items-center justify-between">
            <Text variant="label">{manifest.driver.vehicle} · {manifest.driver.name}</Text>
            <Text variant="body" className="font-medium">{done} of {stops.length} stops</Text>
          </View>
          <View className="h-1.5 rounded-full bg-navy-900 mt-3 overflow-hidden">
            <View className="h-full bg-primary rounded-full" style={{ width: `${stops.length ? (done / stops.length) * 100 : 0}%` }} />
          </View>
          <View className="flex-row gap-5 mt-3">
            <Text variant="caption"><Text className="text-primary text-base font-medium">{laundry}</Text> laundry</Text>
            <Text variant="caption"><Text className="text-base font-medium" style={{ color: PARCEL_BLUE }}>{parcels}</Text> parcels</Text>
            <View className="ml-auto">
              <Text variant="caption"><Text className="text-success text-base font-medium">{day?.fill == null ? "—" : `${Math.round(day.fill * 100)}%`}</Text> loaded</Text>
            </View>
          </View>
          <Pressable
            testID="go-live"
            onPress={toggleSharing}
            className={`flex-row items-center justify-center rounded-xl py-3 mt-4 active:opacity-80 ${sharing ? "bg-navy-600 border border-navy-500" : "bg-primary"}`}
          >
            <Ionicons name={sharing ? "radio" : "navigate"} size={18} color={sharing ? colors.primary : colors.onPrimary} />
            <Text className={`font-semibold ml-2 ${sharing ? "text-ink" : "text-on-primary"}`}>
              {sharing ? "Sharing live location" : "Go live · share location"}
            </Text>
          </Pressable>
        </Card>

        <Text variant="heading" className="mt-6 mb-3">Route optimization</Text>
        {showMiles && day && day.distanceMiles != null ? <Card elevated>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <Ionicons name="git-branch" size={18} color={colors.orange} />
              <Text variant="heading" className="text-base ml-2">Sequenced · {day.distanceMiles} mi</Text>
            </View>
            {day.violations.some((v) => v.code === "negative_load") ? (
              <Badge label="Load error" tone="warning" />
            ) : day.capacity != null || day.capacityBags != null || day.capacityParcels != null ? (
              <Badge label={day.feasible ? "On capacity" : "Over capacity"} tone={day.feasible ? "success" : "warning"} />
            ) : null}
          </View>
          {day.violations.some((v) => v.code === "outside_service_area" && (v.stopId != null || (v.stopIds != null && v.stopIds.length > 0))) ? (
            <Text variant="caption" className="mt-3">{OUTSIDE_SERVICE_AREA}</Text>
          ) : null}
          {day.violations.some((v) => v.code === "window") ? (
            <Text variant="caption" className="mt-3">
              {day.violations.filter((v) => v.code === "window").map((v) => v.message).join(" · ")}
            </Text>
          ) : null}
          <View className="flex-row mt-4">
            <View className="flex-1">
              <Text variant="caption">REMAINING</Text>
              <Text variant="heading" className="mt-0.5">{remaining?.distanceMiles == null ? "—" : `${remaining.distanceMiles} mi`}</Text>
            </View>
            <View className="flex-1">
              <Text variant="caption">EST. FINISH</Text>
              <Text variant="heading" className="mt-0.5">{finishIso ? timeOfDay(finishIso) : "—"}</Text>
            </View>
            <View className="flex-1">
              <Text variant="caption">PEAK LOAD</Text>
              <Text variant="heading" className="mt-0.5">{day.peakLoad}/{day.capacity ?? "—"}</Text>
            </View>
          </View>
          <View className="flex-row items-center mt-4 pt-3 border-t border-navy-600/60">
            <Ionicons name="swap-horizontal" size={16} color={colors.orange} />
            <Text variant="label" className="ml-2 flex-1">Loaded both directions</Text>
            <Text variant="body" className="text-primary font-medium">{Math.round(day.loadedLegRatio * 100)}%</Text>
          </View>
        </Card> : (
          <Card testID="route-miles-hidden">
            <Text variant="heading" className="text-base">Route distance isn't available</Text>
            <Text variant="caption" className="mt-2">Miles stay hidden until WashHQ and every stop have coordinates.</Text>
          </Card>
        )}

        <Text variant="heading" className="mt-6 mb-3">Stops</Text>
        <View className="gap-2.5" testID="stop-list">
          {orderedStops.map((s) => {
            const m = meta(s);
            const held = offRoute.has(s.id);
            const isDone = s.status === "done";
            const isActive = !held && s.status === "active";
            return (
              <Pressable
                key={s.id}
                onPress={() => router.push(`/(app)/stop/${s.id}`)}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={held ? `${m.text}. ${s.customerName}. ${OUTSIDE_SERVICE_AREA}` : isDone ? `Done. ${m.text}. ${s.customerName}` : `${m.text}. ${s.customerName}`}
                testID={`stop-card-${s.id}`}
                style={{ minHeight: 56, opacity: isDone ? 0.5 : 1 }}
              >
                <Card className={isActive ? "border-accent" : ""}>
                  <View className="flex-row items-center">
                    <LoadMark letter={m.letter} shape={m.shape} />
                    <View className="flex-1 ml-3">
                      <Text variant="heading" className="text-sm">{m.text}</Text>
                      <Text variant="caption" className="mt-0.5">{s.customerName} · {s.address}</Text>
                      <View className="mt-1">
                        {held && hasCoords(s) ? <Badge label={OUTSIDE_SERVICE_AREA} tone="warning" /> : <UnverifiedLocation stop={s} />}
                      </View>
                    </View>
                    {s.exception ? (
                      <View className="flex-row items-center">
                        <Ionicons name="warning" size={18} color={colors.danger} />
                        <Text className="text-danger font-semibold ml-1">Exception</Text>
                      </View>
                    ) : isDone ? (
                      <View className="flex-row items-center">
                        <Ionicons name="checkmark-circle" size={18} color={colors.success} />
                        <Text className="text-success font-semibold ml-1">Done</Text>
                      </View>
                    ) : isActive ? (
                      <View className="bg-accent px-3 py-1 rounded-full"><Text className="text-on-accent text-xs font-bold">Next</Text></View>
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
