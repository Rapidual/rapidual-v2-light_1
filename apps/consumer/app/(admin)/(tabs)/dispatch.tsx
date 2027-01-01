import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Badge, Button, Card, Text, useLargeText, useScrollEnd, Skeleton } from "@rapidual/ui";
import { stopKindLabel, STOP_EXCEPTION_LABEL, type RouteStopStatus, type StopRow } from "@rapidual/utils";
import { useRouter } from "expo-router";
import { useConsole } from "@/admin/useConsole";
import { fetchFits, type Fit } from "@/partner/admin";
import type { StaffProfile } from "@/staff/data/ops";
import { dispatchDays, stopTitle } from "@/staff/lib/dispatchBoard";
import { ocToday } from "@/staff/lib/ocDate";
import { useBenchOrder, useBenchRefresh, useBench } from "@/staff/store/bench";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";
import { outcome } from "@/lib/haptics";

const STATUS_LABEL: Record<RouteStopStatus, string> = {
  pending: "Not started", enroute: "On the way", completed: "Done", exception: "Problem",
};

/** Admin: every stop for the next week, by day, and who is driving it. */
export default function Dispatch() {
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const on = useConsole();
  const hydrate = useOps((s) => s.hydrate);
  const ready = useOps((s) => s.ready);
  const error = useOps((s) => s.error);
  const canAssign = useOps((s) => s.roles.admin);
  const drivers = useOps((s) => s.drivers);
  const stops = useOps((s) => s.world.stops);
  const assignStop = useOps((s) => s.assignStop);
  useBenchRefresh();
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => { if (!ready) void hydrate(); }, [hydrate, ready]);

  const days = useMemo(() => dispatchDays(stops), [stops]);
  const today = ocToday();
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([hydrate(), useBench.getState().load()]);
    setRefreshing(false);
  };
  const assign = async (stop: StopRow, driverId: string) => setMessage(outcome(await assignStop(stop.id, driverId, stop.serviceDate)));

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="dispatch-screen">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.primary} />}
      >
        <View className="flex-row flex-wrap items-center justify-between pt-3 mb-4" style={{ gap: 8 }}>
          <Text variant="title" accessibilityRole="header">Assign stops</Text>
          {on ? (
            <Pressable onPress={() => router.push("/live")} accessibilityRole="button" accessibilityLabel="Today on a map" testID="dispatch-map" className="flex-row items-center rounded-full bg-surface border border-line px-4 active:opacity-80" style={{ minHeight: 44 }}>
              <Ionicons name="map" size={18} color={colors.primary} />
              <Text variant="headline" className="ml-2">Map</Text>
            </Pressable>
          ) : null}
        </View>
        {message ? <Text variant="body" accessibilityRole="alert" className="text-danger mb-4" testID="dispatch-message">{message}</Text> : null}

        {!ready ? (
          <Skeleton label="Loading stops" testID="dispatch-loading" />
        ) : error && stops.length === 0 ? (
          <Card testID="dispatch-error">
            <Text variant="heading">Stops didn't load</Text>
            <Text variant="body" className="mt-1 text-ink-2">{error}</Text>
            <Button title="Try again" variant="secondary" className="mt-4" loading={refreshing} onPress={() => void refresh()} testID="dispatch-retry" />
          </Card>
        ) : days.length === 0 ? (
          <Card className="items-center py-10" testID="dispatch-empty">
            <Ionicons name="calendar-outline" size={36} color={colors.ink3} />
            <Text variant="heading" className="mt-3 text-center">No stops in the next week</Text>
            <Text variant="footnote" className="mt-1 text-center">A stop shows here as soon as someone books a pickup.</Text>
            <Button title="Check again" variant="secondary" className="mt-5 self-stretch" loading={refreshing} onPress={() => void refresh()} />
          </Card>
        ) : (
          <>
            {error ? <Text variant="footnote" className="text-danger mb-4">{error}</Text> : null}
            {days.map((day) => (
              <View key={day.date} className="mb-6" testID={`dispatch-day-${day.date}`}>
                <Text variant="heading" accessibilityRole="header">{day.title}</Text>
                <Text variant="footnote" className="mt-0.5 mb-3">{day.summary}</Text>
                {day.stops.map((stop) => (
                  <StopCard key={stop.id} stop={stop} drivers={drivers} today={day.date === today} onAssign={canAssign ? (driverId) => void assign(stop, driverId) : null} />
                ))}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StopCard({ stop, drivers, today, onAssign }: { stop: StopRow; drivers: StaffProfile[]; today: boolean; onAssign: ((driverId: string) => void) | null }) {
  const large = useLargeText();
  const [choosing, setChoosing] = useState(false);
  const driver = drivers.find((d) => d.id === stop.assignedDriverId) ?? null;
  const over = stop.status === "completed" || stop.status === "exception";
  const status = stop.status === "exception" && stop.exception ? STOP_EXCEPTION_LABEL[stop.exception] : STATUS_LABEL[stop.status];
  // A store order can ride with anyone passing by, so say who that is.
  const shopOrder = stop.shopOrderId ?? null;
  const asking = onAssign !== null && !over && shopOrder !== null && (choosing || !stop.assignedDriverId);
  const [fits, setFits] = useState<Fit[]>([]);
  useEffect(() => {
    if (!asking || !shopOrder) return;
    let current = true;
    void fetchFits(shopOrder).then((found) => { if (current && found) setFits(found); });
    return () => { current = false; };
  }, [asking, shopOrder]);
  // Clean and packed, so a driver can really take it. Null when nobody at WashHQ has said.
  const bench = useBenchOrder(stop.kind === "laundry_return" && !over ? stop.orderId : null);
  const place = (id: string) => { const at = fits.findIndex((f) => f.driverId === id); return at < 0 ? fits.length : at; };
  const choices = drivers.filter((d) => d.id !== stop.assignedDriverId).sort((a, b) => place(a.id) - place(b.id));
  const fitLabel = (id: string) => { const f = fits.find((x) => x.driverId === id); return !f ? null : f.minutes === null ? "location unknown" : `adds ${f.minutes} min`; };
  const showChoices = onAssign !== null && !over && (choosing || !stop.assignedDriverId);
  const driverName = driver?.name ?? "Assigned driver";
  // Today it matters whether they're on the road and have said yes.
  const driverState = today && !over ? [driver?.online ? "online" : "offline", stop.acceptedAt ? "accepted" : "not accepted yet"].join(", ") : null;
  return (
    <Card className="mb-3" testID={`dispatch-stop-${stop.id}`}>
      <View className={large ? "items-start" : "flex-row items-start justify-between"} style={{ gap: 8 }}>
        <Text variant="heading" className={large ? "" : "flex-1"}>{stopTitle(stop)}</Text>
        {today || over ? <Badge label={status} tone={stop.status === "exception" ? "danger" : "navy"} /> : null}
      </View>
      <Text variant="footnote" className="mt-0.5">{[stop.windowLabel, stopKindLabel(stop.kind)].filter(Boolean).join(" · ")}</Text>
      <Text variant="footnote" className="mt-0.5">{stop.address}</Text>
      {bench ? (
        <View className="flex-row items-center mt-2" testID={`dispatch-ready-${stop.id}`} accessible accessibilityLabel={bench.readyAt ? "Clean, and ready to go back" : "Still at WashHQ, not ready yet"}>
          <Ionicons name={bench.readyAt ? "checkmark-circle" : "time-outline"} size={18} color={bench.readyAt ? colors.success : colors.ink3} />
          <Text variant="subhead" className="ml-2" style={{ flexShrink: 1 }}>{bench.readyAt ? "Clean, and ready to go back" : "Still at WashHQ, not ready yet"}</Text>
        </View>
      ) : null}

      {stop.assignedDriverId ? (
        <View className="flex-row flex-wrap items-center mt-3" style={{ gap: 8 }}>
          <View
            testID={`dispatch-driver-${stop.id}`}
            accessible
            accessibilityLabel={`Driver: ${driverName}${driverState ? `, ${driverState}` : ""}`}
            className="flex-row items-center rounded-3xl bg-primary-soft px-3 py-2"
            style={{ maxWidth: "100%" }}
          >
            <Ionicons name="car" size={16} color={colors.primary} />
            <Text variant="subhead" className="ml-2 text-primary" style={{ flexShrink: 1, fontWeight: "600" }}>{driverName}</Text>
          </View>
          {driverState ? <Text variant="footnote">{driverState.charAt(0).toUpperCase() + driverState.slice(1)}</Text> : null}
          {onAssign && !over && drivers.length > 1 ? (
            <Pressable onPress={() => setChoosing(!choosing)} accessibilityRole="button" accessibilityLabel={choosing ? "Keep this driver" : `Change the driver for ${stopTitle(stop)}`} className="justify-center px-2" style={{ minHeight: 44 }}>
              <Text variant="subhead" className="text-primary">{choosing ? "Keep" : "Change"}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {showChoices ? (
        <View className="mt-3">
          <Text variant="footnote" className="mb-2">{stop.assignedDriverId ? "Change to" : drivers.length > 0 ? "Needs a driver" : "No approved drivers yet."}</Text>
          {shopOrder ? <Text variant="footnote" className="mb-2">All of this order goes with the driver you pick.</Text> : null}
          <View className="flex-row flex-wrap" style={{ gap: 8 }}>
            {choices.map((d) => (
              <Pressable
                key={d.id}
                testID={`assign-${stop.id}-${d.id}`}
                onPress={() => { setChoosing(false); onAssign?.(d.id); }}
                accessibilityRole="button"
                accessibilityLabel={[`Assign ${stopTitle(stop)} to ${d.name}`, fitLabel(d.id)].filter(Boolean).join(", ")}
                style={{ minHeight: 44, maxWidth: "100%" }}
                className="flex-row items-center rounded-3xl bg-primary px-4 py-2 active:opacity-80"
              >
                <Ionicons name="add" size={18} color={colors.onPrimary} />
                <Text variant="subhead" className="ml-1" style={{ color: colors.onPrimary, flexShrink: 1, fontWeight: "600" }}>{[d.name, fitLabel(d.id)].filter(Boolean).join(", ")}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </Card>
  );
}
