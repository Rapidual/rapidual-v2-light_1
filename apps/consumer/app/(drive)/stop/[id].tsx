import { bagName } from "@/lib/bagName";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text, Card, Button, useBarEnd, useLargeText, EmptyState, Skeleton } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL, STOP_EXCEPTION_LABEL, isLaundryKind, type BagRow } from "@rapidual/utils";
import { cleanBagTag, type ManifestStop, type StopException } from "@rapidual/shared";
import { callSupport } from "@/lib/reach";
import { labelOfPrefs } from "@/staff/lib/prefs";
import { useColors } from "@/theme/tokens";
import { isAccepted } from "@/staff/lib/accepted";
import { useOps } from "@/staff/store/manifest";
import { useOffers } from "@/staff/store/offers";
import { useShift } from "@/staff/store/shift";
import { cameraBlocked, capturePhoto, NO_CAMERA } from "@/staff/lib/photos";
import { failure, success } from "@/staff/lib/haptics";
import { bagFor, unloaded } from "@/staff/lib/outbox";
import { confirmLabel, stopStep, unscanned } from "@/staff/lib/stopStep";
import { BagScanner } from "@/staff/components/BagScanner";
import { PendingNotice } from "@/staff/components/PendingNotice";
import { SwipeToConfirm } from "@/staff/components/SwipeToConfirm";
import { ArriveButton, needsArrival, TripPanel } from "@/staff/components/TripPanel";
import { UnverifiedLocation } from "@/staff/components/UnverifiedLocation";
import { useGoBack } from "@/hooks/useGoBack";
import { KindMark, KINDS, kindOf } from "@/staff/route/kinds";
import { useRouteDay } from "@/staff/route/useRouteDay";
import { MapsButtons, openDirections } from "@/staff/route/maps";
import { useArrivals } from "@/staff/store/arrivals";
import { useRoutePlan } from "@/staff/store/routePlan";

const NO_BAGS: BagRow[] = [];
const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
const returning = (stop: ManifestStop) => stop.kind === "laundry_return" || stop.kind === "redeliver";

function headline(stop: ManifestStop, bagCount: number): string {
  if (isLaundryKind(stop.kind)) return `${returning(stop) ? "Return" : "Pick up"} ${bagWord(stop.bagCount ?? bagCount)}`;
  const parcels = stop.parcelCount ?? 1;
  return stop.kind === "retail_store_pickup"
    ? `Pick up ${parcels} store ${parcels === 1 ? "bag" : "bags"}`
    : `Drop off ${parcels} store ${parcels === 1 ? "bag" : "bags"}`;
}

/** What happened, in words for this stop. `short` is how many bags are there, when it's some and not all. */
function problemWords(stop: ManifestStop, what: StopException, scanned: number, total: number): string {
  if (stop.kind === "retail_store_pickup" && what === "no_show") return "The store is closed or doesn't have it";
  if (!isLaundryKind(stop.kind)) return what === "no_show" ? "I can't leave it here" : STOP_EXCEPTION_LABEL[what];
  if (what === "no_show") return returning(stop) ? "I can't leave it here" : "No bags at the door";
  if (what === "damaged") return "A bag is damaged";
  if (returning(stop)) return "A bag is missing";
  return scanned > 0 && scanned < total ? `Only ${bagWord(scanned)} here, not ${total}` : "The bag count is wrong";
}

const CODES: readonly (readonly [RegExp, (kind: string) => string])[] = [
  [/^The bag says ([0-9A-Z]{6})$/, (kind) => (kind === "retail_store_pickup" ? "Look for this on the bag" : "Check the bag says")],
  [/^Pickup number (.+)$/, () => "Pickup number"],
  [/^Name: (.+)$/, () => "Name on the order"],
  [/^Gate code (.+)$/, () => "Gate code"],
];
/** The server writes what the driver has to read out or type in on its own line. Each gets its own big one. The rest is a note. */
export function stopCodes(note: string, kind: string): { codes: { label: string; value: string }[]; rest: string } {
  const codes: { label: string; value: string }[] = [], rest: string[] = [];
  for (const line of note.split("\n")) {
    const hit = CODES.map(([shape, label]) => ({ value: shape.exec(line.trim())?.[1], label })).find((x) => x.value);
    if (hit) codes.push({ label: hit.label(kind), value: hit.value! }); else rest.push(line);
  }
  return { codes, rest: rest.join("\n").trim() };
}

export default function StopDetail() {
  const colors = useColors();
  const goBack = useGoBack("/(drive)/manifest");
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const stop = useOps((s) => s.manifest.stops.find((x) => x.id === id));
  const allBags = useOps((s) => s.world.bags);
  const total = useOps((s) => s.manifest.stops.length);
  const seqPosition = useOps((s) => s.manifest.stops.findIndex((x) => x.id === id)) + 1;
  const scanStop = useOps((s) => s.scanStop);
  const startStop = useOps((s) => s.startStop);
  const completeStop = useOps((s) => s.completeStop);
  const markException = useOps((s) => s.markException);
  const savePhoto = useOps((s) => s.savePhoto);
  const shift = useShift((s) => s.status);
  const barEnd = useBarEnd();
  const large = useLargeText();
  const ready = useOps((s) => s.ready);
  const hydrate = useOps((s) => s.hydrate);

  const trip = useOffers((s) => s.trips.find((t) => t.stopId === id));
  const refreshTrips = useOffers((s) => s.refresh);
  const planned = useRoutePlan((s) => s.enabled);
  const userId = useOps((s) => s.userId);
  const day = useRouteDay();
  const row = day.rows.filter((r) => r.type === "stop").findIndex((r) => r.key === id);
  const position = planned && row >= 0 ? day.done.length + row + 1 : seqPosition;

  const [photo, setPhoto] = useState<{ uri: string } | null>(null);
  const [problemOpen, setProblemOpen] = useState(false);
  const [problem, setProblem] = useState<StopException | null>(null);
  const [busy, setBusy] = useState<"start" | "photo" | "confirm" | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  // Stops open after going online and accepting. A notification can point here before that.
  const early = shift !== "unknown" && stop !== undefined && stop.status !== "done" && (shift === "offline" || !isAccepted(stop));
  useEffect(() => { if (early) router.replace("/(drive)/manifest"); }, [early, router]);
  if (early) return <View className="flex-1 bg-bg" testID="stop-not-yet" />;

  if (!stop) {
    return (
      <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
        <View className="flex-1 items-center justify-center px-5">
        {ready ? (
          <EmptyState
            className="self-stretch"
            testID="stop-missing"
            icon={<Ionicons name="map-outline" size={32} color={colors.ink3} />}
            title="This stop isn't on your route"
            body="Dispatch may have moved it to another driver or another day."
            action={{ label: "Back to route", onPress: () => router.replace("/(drive)/manifest"), testID: "driver-back-route" }}
            secondary={{ label: "Check again", onPress: () => void hydrate(), testID: "stop-refresh" }}
          />
        ) : <Skeleton label="Loading this stop" className="self-stretch" />}
        </View>
      </SafeAreaView>
    );
  }

  const laundry = isLaundryKind(stop.kind);
  const bags = laundry && stop.orderId ? allBags.filter((b) => b.orderId === stop.orderId) : NO_BAGS;
  const prefs = labelOfPrefs(stop.preferences ?? {});
  const note = [stop.preferences?.notes, stop.notes].map((n) => n?.trim()).filter(Boolean).join("\n");
  const { codes, rest: doorNote } = laundry ? { codes: [], rest: note } : stopCodes(note, stop.kind);
  const dropping = returning(stop) || kindOf(stop.kind) === "retail_dropoff";
  const left = unscanned(stop, bags);
  const scanned = bags.length - left.length, short = stop.kind === "laundry_pickup" && scanned > 0 && left.length > 0;
  const words = (what: StopException) => problemWords(stop, what, scanned, bags.length);
  // On an on-demand pickup there's one more step before scanning: being there.
  const arriving = needsArrival(trip) && stop.stopStatus === "enroute";
  const step = stopStep(stop, bags);
  const toLoad = unloaded({ kind: stop.kind === "redeliver" ? "laundry_return" : stop.kind, loadedTags: stop.loadedTags }, bags).length;
  const say = (text: string | null) => {
    if (text) failure();
    setMessage(text ? { text, bad: true } : null);
  };

  /** Working at the door is being there. The phone usually notices first, and then this does nothing. */
  const here = () => { if (planned) useArrivals.getState().arrived(userId, stop.id, "tap", null); };

  const onStart = async (openMaps: boolean) => {
    setBusy("start");
    const err = await startStop(stop.id);
    setBusy(null);
    say(err);
    if (!err && trip) void refreshTrips();
    if (err) return;
    if (!openMaps) here();
    else openDirections(stop);
  };

  const onScan = async (code: string) => {
    const tag = cleanBagTag(code), known = bagFor(useOps.getState().world, tag);
    // The camera still sees the last one, or they're making sure.
    if (known && known.orderId === stop.orderId && !left.some((b) => b.id === known.id)) { setMessage({ text: `${bagName(known)} is already scanned`, bad: false }); return; }
    const err = await scanStop(stop.id, tag);
    if (err) {
      say(err);
      return;
    }
    here();
    success();
    const bag = bagFor(useOps.getState().world, tag);
    setMessage({ text: `${bag ? bagName(bag) : tag} scanned`, bad: false });
  };

  const onPhoto = async () => {
    setBusy("photo");
    try {
      const uri = await capturePhoto();
      if (!uri) { if (await cameraBlocked()) say(NO_CAMERA); return; }
      const err = await savePhoto(stop.id, uri);
      say(err);
      setPhoto(err ? null : { uri });
    } finally {
      setBusy(null);
    }
  };

  const onConfirm = async () => {
    setBusy("confirm");
    here();
    const err = problem ? await (short && problem === "wrong_bag_count" ? markException(stop.id, problem, `Scanned ${scanned} of ${bags.length}`) : markException(stop.id, problem)) : await completeStop(stop.id);
    setBusy(null);
    say(err);
    if (!err) goBack();
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-row items-center justify-between">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="-ml-2 items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="label">Stop {position} of {total}</Text>
        <Pressable onPress={callSupport} accessibilityRole="button" accessibilityLabel="Call support" testID="stop-support" className="-mr-2 items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name="call-outline" size={22} color={colors.ink} />
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-4" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View className="pt-3">
          <PendingNotice stopId={stop.id} />
          <View className={large ? "" : "flex-row items-center"} style={{ gap: 14 }}>
            <KindMark kind={kindOf(stop.kind)} size={56} />
            <View className={large ? "" : "flex-1"}>
              <Text variant="label">{KINDS[kindOf(stop.kind)].name}</Text>
              <Text variant="title">{headline(stop, bags.length)}</Text>
            </View>
          </View>
          <Pressable onPress={() => openDirections(stop)} accessibilityRole="link" accessibilityLabel={`${stop.customerName}, ${stop.address}. Get directions`} testID="stop-address" className="mt-4 rounded-2xl bg-surface border border-line px-4 py-3 flex-row items-center active:opacity-80" style={{ minHeight: 64 }}>
            <View className="flex-1">
              <Text variant="headline">{stop.customerName}</Text>
              <Text variant="body" className="mt-0.5">{stop.address}</Text>
            </View>
            {large ? null : <Ionicons name="navigate-circle" size={32} color={colors.primary} />}
          </Pressable>
          <View className="mt-2"><UnverifiedLocation stop={stop} /></View>
          {codes.map((c) => (
            <View key={c.label} className="mt-3 rounded-2xl bg-surface border border-line px-4 py-3" testID="stop-code" accessible accessibilityLabel={`${c.label} ${/^[0-9A-Z-]+$/.test(c.value) ? c.value.split("").join(" ") : c.value}`}>
              <Text variant="label">{c.label}</Text>
              <Text variant={c.value.length > 14 ? "title2" : "metric"} className="mt-1" style={/^[0-9A-Z-]+$/.test(c.value) && c.value.length <= 14 ? { letterSpacing: 2 } : undefined}>{c.value}</Text>
            </View>
          ))}
          {doorNote ? (
            <View className="mt-3 rounded-2xl bg-surface-2 border border-line px-4 py-3 flex-row" testID="stop-door-note">
              <Ionicons name="chatbubble-ellipses" size={20} color={colors.pending} style={{ marginTop: 1 }} />
              <View className="flex-1 ml-3">
                <Text variant="label">{stop.kind === "retail_store_pickup" ? "At the store" : "At the door"}</Text>
                <Text variant="headline" className="mt-0.5" testID="stop-note">{doorNote}</Text>
              </View>
            </View>
          ) : null}
        </View>

        {message ? (
          <Text testID="ops-message" accessibilityRole="alert" className={`text-sm mt-4 ${message.bad ? "text-danger" : "text-ink"}`}>{message.text}</Text>
        ) : null}

        {trip && step !== "done" ? <TripPanel trip={trip} onError={say} /> : null}

        {step === "scan" && !problemOpen && !arriving ? (
          <View className="mt-4" testID="stop-scan">
            <Text variant="heading" className="mb-3">Scan {left.length === bags.length ? "every bag" : `${left.length} more`}</Text>
            <BagScanner onScan={(code) => void onScan(code)} />
            {short ? <Button title={`${words("wrong_bag_count")}?`} testID="stop-short" variant="secondary" size="md" onPress={() => { setProblemOpen(true); setProblem("wrong_bag_count"); }} /> : null}
          </View>
        ) : null}

        {photo ? (
          <Card className="mt-4" testID="photo-saved">
            <Image source={{ uri: photo.uri }} style={{ width: "100%", height: 180, borderRadius: 14 }} contentFit="cover" accessibilityLabel="The photo you took" />
            <View className="flex-row items-center mt-3">
              <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              <Text variant="headline" className="ml-2 flex-1">Photo saved</Text>
              {step === "done" ? null : <Button title="Retake" size="md" variant="ghost" loading={busy === "photo"} onPress={() => void onPhoto()} testID="stop-retake" />}
            </View>
          </Card>
        ) : dropping && step === "confirm" && !problemOpen ? (
          <Pressable onPress={() => void onPhoto()} disabled={busy !== null} accessibilityRole="button" accessibilityLabel="Take a photo at the door" accessibilityState={{ busy: busy === "photo" }} testID="stop-proof" className="mt-4 rounded-2xl items-center justify-center active:opacity-80" style={{ minHeight: 160, padding: 16, borderWidth: 2, borderStyle: "dashed", borderColor: colors.primary, backgroundColor: colors.primarySoft }}>
            {busy === "photo" ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="camera" size={38} color={colors.primary} />}
            <Text variant="heading" className="mt-2 text-center">Take a photo at the door</Text>
            <Text variant="footnote" className="mt-1 text-center">It shows where you left it.</Text>
          </Pressable>
        ) : null}

        {bags.length > 0 ? (
          <Card className="mt-4">
            <Text variant="label">{bags.length - left.length} of {bags.length} scanned</Text>
            {bags.map((bag) => {
              const scanned = !left.includes(bag);
              return (
                <View key={bag.id} className="flex-row items-center mt-3">
                  <Ionicons name={scanned ? "checkmark-circle" : "qr-code"} size={18} color={scanned ? colors.success : colors.inkMuted} />
                  <View className="ml-3 flex-1">
                    <Text variant="body" className="text-sm">{bagName(bag)}</Text>
                    <Text variant="caption">{BAG_CUSTODY_LABEL[bag.custody]}</Text>
                  </View>
                </View>
              );
            })}
          </Card>
        ) : null}

        {stop.exception ? (
          <Card className="mt-4 flex-row items-center">
            <Ionicons name="warning" size={18} color={colors.orange} />
            <Text variant="body" className="ml-2">{words(stop.exception)}</Text>
          </Card>
        ) : null}

        {laundry ? (
          <Card className="mt-4" testID="stop-prefs">
            <Text variant="label">Wash preferences</Text>
            {prefs.length > 0 ? (
              <View className="flex-row flex-wrap gap-2 mt-3">
                {prefs.map((l) => (
                  <View key={l} className="rounded-xl bg-surface-2 border border-line px-3 py-1.5" style={{ maxWidth: "100%" }}><Text variant="subhead" className="text-ink">{l}</Text></View>
                ))}
              </View>
            ) : <Text variant="body" className="mt-1">None chosen. Wash as usual.</Text>}
          </Card>
        ) : null}

        {step !== "done" && step !== "start" && !arriving ? (
          <View className={`${large ? "" : "flex-row "}gap-2.5 mt-4`}>
            {photo || (dropping && step === "confirm") ? null : <Button title="Add photo" testID="stop-photo" variant="secondary" size="md" loading={busy === "photo"} onPress={() => void onPhoto()} className={large ? "" : "flex-1"} />}
            <Button
              title={problemOpen ? "Never mind" : "Problem?"}
              testID="stop-problem"
              variant="secondary"
              size="md"
              onPress={() => { setProblemOpen(!problemOpen); setProblem(null); }}
              className={large ? "" : "flex-1"}
            />
          </View>
        ) : null}
        {problemOpen && step !== "done" ? (
          <View className="mt-4" testID="stop-problems">
            <Text variant="label" className="mb-2">What happened?</Text>
            {/* An on-demand pickup with nobody there ends from the wait timer, which also settles the fee. */}
            {(trip?.leg === "pickup" ? ["wrong_bag_count", "damaged"] as const : ["no_show", "wrong_bag_count", "damaged"] as const).map((exception) => (
              <Pressable
                key={exception}
                testID={`problem-${exception}`}
                onPress={() => setProblem(exception)}
                accessibilityRole="radio"
                accessibilityLabel={words(exception)}
                accessibilityState={{ checked: problem === exception }}
                className={`flex-row items-center rounded-2xl border px-4 mb-2 ${problem === exception ? "border-primary bg-navy-600" : "border-line bg-surface"}`}
                style={{ minHeight: 56 }}
              >
                <Ionicons name={problem === exception ? "radio-button-on" : "radio-button-off"} size={20} color={problem === exception ? colors.primary : colors.ink3} />
                <Text className="text-ink ml-3">{words(exception)}</Text>
              </Pressable>
            ))}
            {short && problem === "wrong_bag_count" ? <Text variant="body" className="mt-1" testID="stop-short-why">{`Take the ${bagWord(scanned)}. WashHQ counts them, and the customer pays for what's there.`}</Text> : null}
          </View>
        ) : null}
      </ScrollView>

      {step === "done" ? null : (
        <View className="px-5 pt-2" style={{ paddingBottom: barEnd }}>
          {step === "start" && toLoad > 0 ? (
            <>
              <Text variant="body" className="mb-3 text-center" testID="stop-load-first">{`${bagWord(toLoad)} for this stop ${toLoad === 1 ? "isn't" : "aren't"} in your car yet.`}</Text>
              <Button title="Scan bags into your car" testID="stop-load" onPress={() => router.push("/(drive)/load")} />
            </>
          ) : step === "start" ? (
            <>
              <Button title="Start and get directions" testID="stop-start" loading={busy === "start"} onPress={() => void onStart(true)} />
              <Button title="I'm already here" testID="stop-here" variant="ghost" disabled={busy !== null} onPress={() => void onStart(false)} />
            </>
          ) : problemOpen ? (
            <SwipeToConfirm
              testID="stop-problem-confirm"
              label={problem ? `Swipe to report: ${words(problem)}` : "Pick what happened"}
              disabled={!problem}
              busy={busy === "confirm"}
              onConfirm={() => void onConfirm()}
            />
          ) : arriving && trip ? (
            <>
              <ArriveButton trip={trip} onError={say} />
              <View className="mt-2"><MapsButtons place={stop} /></View>
            </>
          ) : step === "scan" ? (
            <MapsButtons place={stop} />
          ) : (
            <SwipeToConfirm testID="stop-confirm" label={confirmLabel(stop)} busy={busy === "confirm"} onConfirm={() => void onConfirm()} />
          )}
        </View>
      )}
    </SafeAreaView>
  );
}
