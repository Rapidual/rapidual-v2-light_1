import { bagName } from "@/lib/bagName";
import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, ReduceMotion } from "react-native-reanimated";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { clockLabel } from "@rapidual/shared";
import { Button, Card, Text, useLargeText } from "@rapidual/ui";
import { UnverifiedLocation } from "@/staff/components/UnverifiedLocation";
import type { WashHqPoint } from "@/staff/data/depot";
import { failure, tick } from "@/staff/lib/haptics";
import { useOps } from "@/staff/store/manifest";
import { useOnline } from "@/store/online";
import { useColors } from "@/theme/tokens";
import { KindMark, KINDS, kindOf, stopLoad, stopTitle } from "@/staff/route/kinds";
import { MapsButtons } from "@/staff/route/maps";
import { etaLabel, type RouteRow } from "@/staff/route/plan";
import { pinsOf, RouteMap } from "@/staff/route/RouteMap";
import { bagsInCar, type RouteDay as Day } from "@/staff/route/useRouteDay";

/** How long "Route updated" stays up. */
export const NOTICE_MS = 6000;
const MOVE = LinearTransition.springify().damping(20).stiffness(160).reduceMotion(ReduceMotion.System);

const bags = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
export const rowTitle = (row: RouteRow, aboard: number) =>
  row.type === "stop" ? stopTitle(row.stop) : aboard > 0 ? `${KINDS.depot_unload.name} · ${bags(aboard)}` : KINDS.depot_unload.name;
const rowLoad = (row: RouteRow, aboard: number) => (row.type === "stop" ? stopLoad(row.stop) : aboard > 0 ? bags(aboard) : null);
const rowKind = (row: RouteRow) => (row.type === "stop" ? kindOf(row.stop.kind) : "depot_unload");
const rowWhere = (row: RouteRow, washHq: WashHqPoint | null) =>
  row.type === "stop" ? row.stop.address : washHq && !washHq.placeholder && washHq.addressLine ? washHq.addressLine : "Ask dispatch where. The address isn't set yet.";
export const rowEta = (row: RouteRow, times: boolean) => (times && row.planned ? etaLabel(row.planned.etaMin) : null);

/** The one thing to do now, big enough to read from a phone mount. */
export function NextCard({ row, day, washHq, onError }: { row: RouteRow; day: Day; washHq: WashHqPoint | null; onError: (message: string | null) => void }) {
  const router = useRouter();
  const large = useLargeText();
  const startStop = useOps((s) => s.startStop);
  const under = row.type === "stop" && row.stop.stopStatus === "enroute";
  // Once they've set off, the time was for getting there. It stays until they arrive.
  const eta = rowEta(row, day.times);
  const load = rowLoad(row, day.aboard);
  const late = eta && row.planned && row.planned.lateMin >= 1 ? Math.round(row.planned.lateMin) : 0;
  const start = async () => {
    if (row.type !== "stop" || under) return;
    const message = await startStop(row.stop.id);
    if (message) failure();
    onError(message);
  };
  return (
    <Card elevated className="mb-4" testID="next-stop">
      <View className={large ? "" : "flex-row items-start"} style={{ gap: 14 }}>
        <KindMark kind={rowKind(row)} size={56} />
        <View className={large ? "" : "flex-1"}>
          <Text variant="label">{under ? "On the way" : "Next stop"}</Text>
          <Text variant="heading" className="mt-0.5" testID="next-stop-title">{KINDS[rowKind(row)].name}</Text>
          {load ? <Text variant="body">{load}</Text> : null}
        </View>
        {eta ? (
          <View className={large ? "" : "items-end"} accessible accessibilityLabel={`Arrive about ${eta}`} testID="next-stop-eta">
            <Text variant="label">Arrive about</Text>
            <Text variant="title2" className="mt-0.5">{eta}</Text>
          </View>
        ) : null}
      </View>
      <Text variant="body" className="mt-3 text-ink">{row.type === "stop" ? row.stop.customerName : "WashHQ"}</Text>
      <Text variant="body" className="mt-0.5">{rowWhere(row, washHq)}</Text>
      {late ? <Text variant="footnote" className="mt-1 text-danger" testID="next-stop-late">About {late} min past its window</Text> : null}
      {row.type === "stop" ? (
        <>
          <View className="mt-2"><UnverifiedLocation stop={row.stop} /></View>
          <Button title={under ? "Open stop" : "Start stop"} className="mt-4" testID="open-next-stop" onPress={() => router.push(`/(drive)/stop/${row.stop.id}`)} />
          {/* Asking for directions is setting off. The customer sees the driver coming. */}
          <MapsButtons place={row.stop} className="mt-2.5" onOpen={() => void start()} />
        </>
      ) : (
        <>
          <Aboard />
          {washHq && !washHq.placeholder ? <MapsButtons place={{ lat: washHq.lat, lng: washHq.lng, address: washHq.addressLine ?? "" }} className="mt-4" /> : null}
        </>
      )}
    </Card>
  );
}

/** The bags to hand over, by tag. Each one leaves this list as WashHQ scans it in, so an empty car is an empty list. */
function Aboard() {
  const colors = useColors();
  const world = useOps((s) => s.world);
  const hydrate = useOps((s) => s.hydrate);
  const stops = useOps((s) => s.manifest.stops);
  const bags = bagsInCar(world, stops);
  const some = bags.length > 0;
  // WashHQ is scanning while the driver stands there.
  useEffect(() => {
    if (!some) return;
    const every = setInterval(() => void hydrate(), HANDOFF_MS);
    return () => clearInterval(every);
  }, [some, hydrate]);
  if (!some) return null;
  return (
    <View className="mt-4 pt-3 border-t border-line" testID="aboard" accessibilityLiveRegion="polite">
      <Text variant="label">{`Hand over ${bags.length} ${bags.length === 1 ? "bag" : "bags"}`}</Text>
      {bags.map((b) => <View key={b.id} className="flex-row items-center mt-2"><Ionicons name="qr-code" size={18} color={colors.inkMuted} /><Text variant="body" className="ml-3 text-ink">{bagName(b)}</Text></View>)}
      <Text variant="footnote" className="mt-3">WashHQ scans each one. It leaves this list when they do.</Text>
    </View>
  );
}
/** How often the list is asked for at WashHQ's door. */
const HANDOFF_MS = 12_000;

function Row({ row, n, day, washHq }: { row: RouteRow; n: number; day: Day; washHq: WashHqPoint | null }) {
  const router = useRouter();
  const large = useLargeText();
  const eta = rowEta(row, day.times);
  const title = rowTitle(row, day.aboard);
  const load = rowLoad(row, day.aboard);
  const who = row.type === "stop" ? row.stop.customerName : null;
  const where = rowWhere(row, washHq);
  const body = (
    <Card>
      <View className={large ? "" : "flex-row items-center"} style={{ gap: 14 }}>
        <KindMark kind={rowKind(row)} n={n} />
        <View className={large ? "" : "flex-1"}>
          <Text variant="headline">{KINDS[rowKind(row)].name}</Text>
          <Text variant="footnote" className="mt-0.5">{[load, who].filter(Boolean).join(" · ")}</Text>
          <Text variant="footnote">{where}</Text>
          {row.type === "stop" ? <View className="mt-1"><UnverifiedLocation stop={row.stop} /></View> : null}
        </View>
        {eta ? <Text variant="headline" testID={`eta-${row.key}`}>{eta}</Text> : null}
      </View>
    </Card>
  );
  const label = [`Stop ${n}`, title, who, where, eta ? `about ${eta}` : null].filter(Boolean).join(". ");
  return (
    <Animated.View layout={MOVE} entering={FadeIn.duration(220).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(160).reduceMotion(ReduceMotion.System)} testID={`route-row-${row.key}`}>
      {row.type === "stop" ? (
        <Pressable onPress={() => router.push(`/(drive)/stop/${row.stop.id}`)} accessibilityRole="button" accessibilityLabel={label} testID={`stop-card-${row.stop.id}`} className="active:opacity-80">{body}</Pressable>
      ) : <View accessible accessibilityLabel={label}>{body}</View>}
    </Animated.View>
  );
}

/** One line on how good the times are. Nothing when they're simply right. */
function timesNote(day: Day, online: boolean): string | null {
  if (!day.plan || day.rows.length === 0) return null;
  if (!day.times) return online ? "Arrival times come back when your route updates." : "Arrival times come back when you have signal.";
  return online ? null : `No signal. Arrival times are from ${clockLabel(day.plan.at)}.`;
}

/** The driver's day in the engine's order: the next stop, the map, then everything after it. */
export function RouteDay({ day, driver, washHq, accept }: { day: Day; driver: { lat: number; lng: number } | null; washHq: WashHqPoint | null; accept: ReactNode }) {
  const colors = useColors();
  const router = useRouter();
  const online = useOnline((s) => s.online);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [first, ...rest] = day.rows;
  const last = day.rows.at(-1);
  const end = last ? rowEta(last, day.times) : null;

  // Say it once, when it happens. Opening the screen isn't a change.
  const [notice, setNotice] = useState<string | null>(null);
  const [seen, setSeen] = useState(day.changes);
  const nextName = first ? rowTitle(first, day.aboard) : null;
  useEffect(() => {
    if (day.changes === seen) return;
    setSeen(day.changes);
    const text = nextName ? `Route updated. Next: ${nextName}` : "Route updated";
    setNotice(text);
    tick();
    AccessibilityInfo.announceForAccessibility(text);
  }, [day.changes, nextName, seen]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const note = timesNote(day, online);

  return (
    <View testID="route-day">
      {error ? <Text testID="route-error" accessibilityRole="alert" className="text-danger mb-3">{error}</Text> : null}
      {notice ? (
        <Animated.View entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(200).reduceMotion(ReduceMotion.System)}>
          <View className="flex-row items-center rounded-2xl bg-surface-2 border border-line px-4 py-3 mb-4" testID="route-updated">
            <Ionicons name="swap-vertical" size={20} color={colors.pending} />
            <Text variant="subhead" className="ml-3 flex-1 text-ink">{notice}</Text>
          </View>
        </Animated.View>
      ) : null}
      {accept}
      {first ? <NextCard key={first.key} row={first} day={day} washHq={washHq} onError={setError} /> : accept ? null : (
        <Card elevated className="mb-4" testID="route-done">
          <Text variant="heading">Route complete</Text>
          <Text variant="caption" className="mt-1">{day.done.length} of {day.total} stops finished. New stops show up here.</Text>
        </Card>
      )}

      <Card className="mb-4">
        <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 6 }}>
          <Text variant="headline">{day.done.length} of {day.total} stops done</Text>
          {end && day.rows.length > 1 ? <Text variant="subhead" testID="last-eta">Last stop about {end}</Text> : null}
        </View>
        <View className="h-1.5 rounded-full bg-surface-2 mt-3 overflow-hidden" accessibilityElementsHidden>
          <View className="h-full bg-primary rounded-full" style={{ width: `${day.total ? (day.done.length / day.total) * 100 : 0}%` }} />
        </View>
        {note ? <Text variant="footnote" className="mt-3" testID="times-note">{note}</Text> : null}
      </Card>

      {day.rows.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Map of the ${day.rows.length} ${day.rows.length === 1 ? "stop" : "stops"} left`} testID="open-route-map" onPress={() => router.push("/(drive)/route-map")} className="rounded-3xl overflow-hidden border border-line active:opacity-80" >
          <View style={{ height: 180 }} pointerEvents="none"><RouteMap pins={pinsOf(day.rows, washHq)} driver={driver} /></View>
          <View className="flex-row items-center justify-center bg-surface border-t border-line" style={{ minHeight: 48, paddingVertical: 6 }}>
            <Ionicons name="map-outline" size={18} color={colors.ink} />
            <Text variant="headline" className="ml-2">See the whole route</Text>
          </View>
        </Pressable>
      ) : null}

      {rest.length > 0 ? <Text variant="heading" className="mt-6 mb-3" accessibilityRole="header">After that</Text> : null}
      <View style={{ gap: 10 }} testID="stop-list">
        {rest.map((row, i) => <Row key={row.key} row={row} n={i + 2} day={day} washHq={washHq} />)}
      </View>

      {day.done.length > 0 ? (
        <>
          <Button title={showDone ? "Hide finished stops" : `Finished stops (${day.done.length})`} variant="ghost" className="mt-4" testID="toggle-done" onPress={() => setShowDone(!showDone)} />
          {showDone ? (
            <View style={{ gap: 10 }} testID="done-list">
              {day.done.map((stop) => (
                <Pressable key={stop.id} accessibilityRole="button" accessibilityLabel={`${stop.exception ? "Problem reported" : "Done"}. ${stopTitle(stop)}. ${stop.customerName}`} testID={`stop-card-${stop.id}`} onPress={() => router.push(`/(drive)/stop/${stop.id}`)}>
                  <Card>
                    <View className="flex-row items-center" style={{ gap: 14 }}>
                      <Ionicons name={stop.exception ? "warning" : "checkmark-circle"} size={24} color={stop.exception ? colors.danger : colors.success} />
                      <View className="flex-1"><Text variant="headline">{stopTitle(stop)}</Text><Text variant="footnote" className="mt-0.5">{stop.customerName}</Text></View>
                    </View>
                  </Card>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
