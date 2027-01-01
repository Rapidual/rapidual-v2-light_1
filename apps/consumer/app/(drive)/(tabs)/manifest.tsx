import { PushAsk } from "@/components/PushAsk";
import { useEffect, useMemo, useState } from "react";
import { View, ScrollView, Pressable, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Text, Card, Badge, Button, useScrollEnd } from "@rapidual/ui";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { isRetailKind, openRouteIdsForDriver } from "@rapidual/utils";
import { clockLabel, dayLabel, type ManifestStop } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import { useManifest } from "@/staff/store/manifest";
import { PendingNotice } from "@/staff/components/PendingNotice";
import { ManifestMap } from "@/staff/components/map/ManifestMap";
import { DriverHome, TodayEarnings } from "@/staff/components/DriverHome";
import { hasCoords } from "@/staff/components/map/projection";
import { OUTSIDE_SERVICE_AREA, UnverifiedLocation } from "@/staff/components/UnverifiedLocation";
import { planFullDay, planRemaining } from "@/staff/lib/optimize";
import { useDriverPosition } from "@/staff/lib/location";
import { ocToday } from "@/staff/lib/ocDate";
import { useOutbox } from "@/staff/store/outbox";
import { useShift } from "@/staff/store/shift";
import { isAccepted } from "@/staff/lib/accepted";
import { KindMark, kindOf, stopTitle } from "@/staff/route/kinds";
import { LoadCard } from "@/staff/components/LoadCard";
import { NextCard, RouteDay } from "@/staff/route/RouteDay";
import { useRouteDay } from "@/staff/route/useRouteDay";
import { useRoutePlan } from "@/staff/store/routePlan";
import { classifyDepot, loadWashHq, type WashHqLoad } from "@/staff/data/depot";

/** "3 laundry, 1 retail." The addresses come with accepting. */
function waitingText(stops: readonly ManifestStop[]): string {
  const retail = stops.filter((s) => isRetailKind(s.kind)).length;
  const parts = [stops.length - retail > 0 ? `${stops.length - retail} laundry` : null, retail > 0 ? `${retail} retail` : null];
  return `${parts.filter(Boolean).join(", ")}.`;
}

export default function Manifest() {
  const colors = useColors();
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const manifest = useManifest((s) => s.manifest);
  const world = useManifest((s) => s.world);
  const userId = useManifest((s) => s.userId);
  const hydrate = useManifest((s) => s.hydrate);
  const loadError = useManifest((s) => s.error);
  const pending = useOutbox((s) => s.items.some((i) => i.userId === userId));
  useEffect(() => { void hydrate(); }, [hydrate]);
  const shift = useShift();
  const online = shift.status === "online";
  // A stop is on the route once the driver is online and has accepted it.
  const route = useMemo(
    () => ({ ...manifest, stops: online ? manifest.stops.filter(isAccepted) : [] }),
    [manifest, online],
  );
  const stops = route.stops;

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
  const routeIds = useMemo(
    () => openRouteIdsForDriver(world.stops, userId, ocToday()),
    [world.stops, userId],
  );
  const acceptRoute = useManifest((s) => s.acceptRoute);
  const [accepting, setAccepting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const waiting = manifest.stops.filter((s) => !isAccepted(s));
  const toAccept = waiting.length;
  // The day's first open stop. When that one is still waiting to be accepted, the first one that isn't.
  const first = manifest.stops.find((s) => s.status === "active");
  const nextStop = first && !isAccepted(first) ? stops.find((s) => s.status !== "done") ?? null : stops.find((s) => s.status === "active") ?? null;

  const onAccept = async () => {
    setAccepting(true);
    setMessage(await acceptRoute());
    setAccepting(false);
  };
  const onRefresh = async () => {
    setRefreshing(true);
    await hydrate();
    setRefreshing(false);
  };

  const day = useMemo(() => planFullDay(route, depotPoint, liveFix), [route, depotPoint, liveFix]);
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
  const planned = useRoutePlan((s) => s.enabled);
  const engineDay = useRouteDay(orderedStops);
  const onRouteLocated = located.filter((stop) => !offRoute.has(stop.id));
  const remaining = useMemo(() => planRemaining(route, liveFix), [route, liveFix]);
  const measuredMinutes = remaining?.durationMinutes;
  const finishIso = measuredMinutes == null
    ? null
    : new Date(Date.now() + measuredMinutes * 60_000).toISOString();
  const showMiles = day != null
    && day.depot != null
    && day.distanceMiles != null
    && day.durationMinutes != null
    && !day.depotLegsUnmeasured;

  const errors = (
    <>
      <PendingNotice />
      {shift.error ? <Text testID="shift-error" accessibilityRole="alert" className="text-danger mb-3">{shift.error}</Text> : null}
      {message ? <Text testID="ops-message" accessibilityRole="alert" className="text-danger mb-3">{message}</Text> : null}
      {/* The notice above already says there's no signal. */}
      {loadError && !pending ? <Text accessibilityRole="alert" className="text-danger mb-3">{loadError}</Text> : null}
    </>
  );
  const goOffline = online ? (
    <Pressable
      testID="go-offline"
      onPress={() => void shift.goOffline()}
      disabled={shift.busy}
      accessibilityRole="button"
      accessibilityLabel="Go offline"
      accessibilityState={{ busy: shift.busy, disabled: shift.busy }}
      className="rounded-full bg-surface border border-line px-4 items-center justify-center active:opacity-80"
      style={{ minHeight: 48, opacity: shift.busy ? 0.5 : 1 }}
    >
      <Text variant="headline">Go offline</Text>
    </Pressable>
  ) : null;

  const acceptCard = toAccept > 0 ? (
    <Card elevated className="mb-4" testID="accept-route">
      <Text variant="heading">{toAccept === 1 ? "1 new stop" : `${toAccept} new stops`}</Text>
      <Text variant="footnote" className="mt-1">Dispatch added to your route. {waitingText(waiting)}</Text>
      <Button title="Accept" className="mt-4" testID="accept-route-button" loading={accepting} onPress={() => void onAccept()} />
    </Card>
  ) : null;

  if (stops.length === 0) {
    const status = online ? "You're online" : shift.status === "offline" ? "You're offline" : "Checking your shift";
    return (
      <DriverHome
        driver={liveFix}
        status={status}
        detail={online ? "Customers on your route can see you." : null}
        topRight={goOffline}
      >
        {errors}
        {online && toAccept > 0 ? (
          <View testID="accept-route">
            <Text variant="title2">Your route is ready</Text>
            <Text variant="body" className="mt-1 text-ink-2">{toAccept} {toAccept === 1 ? "stop" : "stops"} today. {waitingText(waiting)}</Text>
            <Button title="Accept route" className="mt-4" testID="accept-route-button" loading={accepting} onPress={() => void onAccept()} />
          </View>
        ) : online ? (
          <View testID="no-stops">
            <Text variant="title2">No stops yet</Text>
            <Text variant="body" className="mt-1 text-ink-2">Stay online. New stops show up here.</Text>
            <PushAsk title="Get a notification for each new stop." style={{ marginTop: 12 }} />
            <Button title="Check again" variant="secondary" className="mt-4" testID="check-again" loading={refreshing} onPress={() => void onRefresh()} />
          </View>
        ) : (
          <>
            <TodayEarnings />
            {shift.status === "unknown" && shift.error ? (
              <Button title="Try again" testID="shift-retry" onPress={() => void shift.load(userId, routeIds)} />
            ) : (
              <>
              <Text variant="footnote" className="mb-3 text-center" testID="go-live-why">Going online shares your location with customers on your route, also while you're in Maps. It stops when you go offline.</Text>
              <Button title="Go online" testID="go-live" loading={shift.busy} disabled={shift.status === "unknown"} onPress={() => void shift.goOnline(routeIds)} />
              </>
            )}
          </>
        )}
      </DriverHome>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.ink} />}
      >
        <View className="flex-row flex-wrap items-center justify-between pt-2 pb-4" style={{ gap: 12 }}>
          {/* A real width, so with large text the button drops below instead of squeezing this. */}
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 200 }}>
            <Text variant="label">Today · {dayLabel(ocToday())}</Text>
            <Text variant="title" className="mt-1">You're online</Text>
            {shift.startedAt ? <Text variant="footnote" className="mt-0.5">Since {clockLabel(shift.startedAt)}. Customers on your route can see you.</Text> : null}
          </View>
          {goOffline}
        </View>
        {errors}
        <LoadCard />
        {planned ? (
          <RouteDay day={engineDay} driver={liveFix} washHq={depotPoint} accept={acceptCard} />
        ) : (
          <>
            {/* One thing to do next: accept, or drive. */}
            {acceptCard ? acceptCard : nextStop ? (
              <NextCard row={{ key: nextStop.id, type: "stop", stop: nextStop, planned: null }} day={engineDay} washHq={depotPoint} onError={setMessage} />
            ) : engineDay.aboard > 0 ? (
              <NextCard row={{ key: "washhq", type: "washhq", planned: null }} day={engineDay} washHq={depotPoint} onError={setMessage} />
            ) : (
              <Card elevated className="mb-4" testID="route-done">
                <Text variant="heading">Route complete</Text>
                <Text variant="caption" className="mt-1">{done} of {stops.length} stops finished. New stops show up here.</Text>
              </Card>
            )}
            <View className="mb-4" accessible accessibilityLabel={`${done} of ${stops.length} stops done`} testID="route-progress">
              <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 6 }}>
                <Text variant="headline">{done} of {stops.length} stops</Text>
                <Text variant="footnote">{[laundry > 0 ? `${laundry} laundry` : null, parcels > 0 ? `${parcels} store` : null].filter(Boolean).join(", ")}</Text>
              </View>
              {/* One piece for each stop, so what's left can be counted at a glance. */}
              <View className="flex-row mt-2" style={{ gap: 4 }}>
                {stops.map((s) => <View key={s.id} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: s.exception ? colors.danger : s.status === "done" ? colors.success : s.status === "active" ? colors.primary : colors.line }} />)}
              </View>
            </View>
            {liveFix || onRouteLocated.length > 0 ? (
              <ManifestMap stops={orderedStops.filter((stop) => !offRoute.has(stop.id))} driver={liveFix} height={210} />
            ) : (
              <Card className="mb-4" testID="address-only-route">
                <Text variant="heading">These stops aren't on the map</Text>
                <Text variant="caption" className="mt-2">Go by the address. Tap a stop for directions.</Text>
                {orderedStops.map((s) => (
                  <Text key={s.id} variant="caption" className="mt-2">{s.customerName} · {s.address}</Text>
                ))}
              </Card>
            )}

            <Text variant="heading" className="mt-6 mb-3">Stops</Text>
            <View className="gap-2.5" testID="stop-list">
              {orderedStops.map((s) => {
                const title = stopTitle(s);
                const held = offRoute.has(s.id);
                const isDone = s.status === "done";
                const isActive = !held && s.status === "active";
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => router.push(`/(drive)/stop/${s.id}`)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                    accessibilityLabel={held ? `${title}. ${s.customerName}. ${OUTSIDE_SERVICE_AREA}` : s.exception ? `Problem reported. ${title}. ${s.customerName}` : isDone ? `Done. ${title}. ${s.customerName}` : `${title}. ${s.customerName}`}
                    testID={`stop-card-${s.id}`}
                    style={{ minHeight: 56 }}
                  >
                    <Card className={isActive ? "border-primary" : ""}>
                      <View className="flex-row items-center">
                        <KindMark kind={kindOf(s.kind)} n={stops.indexOf(s) + 1} />
                        <View className="flex-1 ml-3">
                          <Text variant="headline" style={isDone ? { color: colors.ink2 } : undefined}>{title}</Text>
                          <Text variant="caption" className="mt-0.5">{s.customerName} · {s.address}</Text>
                          <View className="mt-1">
                            {held && hasCoords(s) ? <Badge label={OUTSIDE_SERVICE_AREA} tone="warning" /> : <UnverifiedLocation stop={s} />}
                          </View>
                        </View>
                        {s.exception ? (
                          <View className="flex-row items-center">
                            <Ionicons name="warning" size={18} color={colors.danger} />
                            <Text className="text-danger font-semibold ml-1">Problem</Text>
                          </View>
                        ) : isDone ? (
                          <View className="flex-row items-center">
                            <Ionicons name="checkmark-circle" size={18} color={colors.success} />
                            <Text className="text-success font-semibold ml-1">Done</Text>
                          </View>
                        ) : isActive ? (
                          <View className="bg-accent px-3 py-1 rounded-full"><Text className="text-on-accent text-xs font-bold">Next</Text></View>
                        ) : (
                          <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
                        )}
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
            </View>

            <Text variant="heading" className="mt-6 mb-3">Route</Text>
            {depot && depotPoint == null ? (
              <Card
                testID="washhq-address-missing"
                accessibilityLabel={depotClass === "outside" ? "WashHQ is outside the service area" : "WashHQ isn't on the map yet"}
                className="mb-4"
              >
                <Text variant="heading">{depotClass === "outside" ? "WashHQ is outside the service area" : "WashHQ isn't on the map yet"}</Text>
                <Text variant="caption" className="mt-2">
                  {depot.status === "error"
                    ? depot.message
                    : depotClass === "outside"
                      ? "Your stops and directions still work. Only the miles are missing."
                      : "Your stops and directions still work. Only the miles are missing."}
                </Text>
              </Card>
            ) : null}
            {showMiles && day && day.distanceMiles != null ? day.distanceMiles <= 0 ? (
              // Nothing left to drive. "0 mi" would read as a mistake.
              <Card testID="route-no-miles"><Text variant="footnote">Miles show when there are two or more stops to drive between.</Text></Card>
            ) : <Card elevated>
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center">
                  <Ionicons name="git-branch" size={18} color={colors.orange} />
                  <Text variant="heading" className="text-base ml-2">Whole route · {day.distanceMiles} mi</Text>
                </View>
                {day.violations.some((v) => v.code === "negative_load") ? (
                  <Badge label="Check the load" tone="warning" />
                ) : day.capacity != null || day.capacityBags != null || day.capacityParcels != null ? (
                  <Badge label={day.feasible ? "Fits in the car" : "Too much for one trip"} tone={day.feasible ? "success" : "warning"} />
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
                  <Text variant="caption">Remaining</Text>
                  <Text variant="heading" className="mt-0.5">{remaining?.distanceMiles == null ? "—" : `${remaining.distanceMiles} mi`}</Text>
                </View>
                <View className="flex-1">
                  <Text variant="caption">Done about</Text>
                  <Text variant="heading" className="mt-0.5">{finishIso ? clockLabel(finishIso) : "—"}</Text>
                </View>
                {day.capacity == null ? null : (
                  <View className="flex-1">
                    <Text variant="caption">Most at once</Text>
                    <Text variant="heading" className="mt-0.5">{day.peakLoad} of {day.capacity}</Text>
                  </View>
                )}
              </View>
            </Card> : (
              <Card testID="route-miles-hidden">
                <Text variant="heading" className="text-base">No miles for this route yet</Text>
                <Text variant="caption" className="mt-2">We need a map spot for WashHQ and every stop first. Your stops and directions still work.</Text>
              </Card>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
