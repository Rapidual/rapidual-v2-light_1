import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, Modal, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Button, Text, ThemeProvider, useBarEnd, useTheme } from "@rapidual/ui";
import { success } from "@/staff/lib/haptics";
import { formatUsd } from "@/staff/lib/money";
import { answerRouteOffer, loadRouteOffer, type RouteOffer } from "@/staff/data/routeOffers";
import { useOps } from "@/staff/store/manifest";
import { useOffers } from "@/staff/store/offers";
import { useRoutePlan } from "@/staff/store/routePlan";
import { useShift } from "@/staff/store/shift";
import { useColors } from "@/theme/tokens";
import { KindMark, KINDS } from "@/staff/route/kinds";
import type { PlannedKind } from "@/staff/route/plan";

export const ROUTE_OFFER_POLL_MS = 5000;

const PARTS: [keyof Pick<RouteOffer, "laundryPickups" | "storePickups" | "storeDrops" | "laundryReturns">, PlannedKind][] = [
  ["laundryPickups", "laundry_pickup"], ["storePickups", "retail_store_pickup"], ["storeDrops", "retail_dropoff"], ["laundryReturns", "laundry_return"],
];
const stopWord = (n: number) => `${n} ${n === 1 ? "stop" : "stops"}`;
export const offerStops = (o: RouteOffer) => o.laundryPickups + o.storePickups + o.storeDrops + o.laundryReturns;
/** Null when nobody worked it out, and then the card leaves it off. */
export const offerAdds = (o: RouteOffer) =>
  o.addedMinutes === null ? null : `Adds about ${o.addedMinutes} min${o.addedMiles === null ? "" : ` · ${o.addedMiles.toFixed(1)} mi`}`;

function Card({ offer, busy, error, onAnswer }: { offer: RouteOffer; busy: "yes" | "no" | null; error: string | null; onAnswer: (yes: boolean) => void }) {
  const bottom = useBarEnd();
  const stops = offerStops(offer);
  const [left, setLeft] = useState(offer.secondsLeft);
  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((offer.endsAt - Date.now()) / 1000))), 500);
    return () => clearInterval(timer);
  }, [offer.endsAt]);
  const adds = offerAdds(offer);
  useEffect(() => { AccessibilityInfo.announceForAccessibility([`New stops. ${stopWord(stops)}`, adds, `${offer.secondsLeft} seconds to answer`].filter(Boolean).join(". ")); }, [adds, offer, stops]);
  return (
    <View className="flex-1 bg-bg" testID="route-offer">
      <SafeAreaView edges={["top"]} className="flex-1">
        <ScrollView bounces={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16 }}>
          <View className="flex-row justify-between items-center" style={{ flexWrap: "wrap", gap: 8 }}>
            <Text variant="headline">New stops</Text>
            <Text variant="headline" testID="route-offer-seconds" accessibilityLabel={`${left} seconds left`}>{left}s</Text>
          </View>
          <View className="py-8 flex-1 justify-center">
            <Text variant="display" className="text-center" testID="route-offer-title">{stopWord(stops)}{offer.cities.length > 0 ? ` in ${offer.cities.join(" and ")}` : ""}</Text>
            {adds ? <Text variant="title2" className="text-center mt-2" testID="route-offer-adds">{adds}</Text> : null}
            <Text variant="body" className="text-center mt-2 text-ink-2" testID="route-offer-pay">{offer.payCents === null ? "Pay isn't set yet" : formatUsd(offer.payCents)}</Text>
          </View>
          {PARTS.map(([key, kind]) => offer[key] > 0 ? (
            <View key={kind} className="flex-row items-center py-2.5" accessible accessibilityLabel={`${offer[key]} ${KINDS[kind].name}`}>
              <KindMark kind={kind} />
              <Text variant="headline" className="ml-4 flex-1">{offer[key]} × {KINDS[kind].name}</Text>
            </View>
          ) : null)}
          <Text variant="footnote" className="text-center mt-4">You get the addresses when you accept. Saying no never counts against you.</Text>
        </ScrollView>
        <View className="px-5 pt-2" style={{ paddingBottom: bottom }}>
          {error ? <Text variant="body" className="text-danger mb-3 text-center" accessibilityRole="alert" testID="route-offer-error">{error}</Text> : null}
          <Button title="Accept" testID="route-offer-accept" loading={busy === "yes"} disabled={busy === "no"} onPress={() => onAnswer(true)} />
          <Button title="No thanks" variant="ghost" className="mt-1" testID="route-offer-decline" disabled={busy !== null} onPress={() => onAnswer(false)} />
        </View>
      </SafeAreaView>
    </View>
  );
}

/** Several stops offered as one card. Off until the server says offers are on, and it isn't asked until then. */
export function RouteOfferHost() {
  const colors = useColors();
  const { scheme } = useTheme();
  const router = useRouter();
  const on = useRoutePlan((s) => s.offers);
  const online = useShift((s) => s.status === "online");
  // A trip with a customer waiting comes first. Two full-screen cards can't both show.
  const other = useOffers((s) => s.offer !== null || s.gone);
  const [offer, setOffer] = useState<RouteOffer | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  const answering = useRef(false);

  const look = useCallback(async () => {
    const next = await loadRouteOffer();
    if (next === undefined || answering.current) return;
    if (next && next.id !== shown.current) { success(); setGone(false); setError(null); setOffer(next); }
    else if (!next && shown.current) { setOffer(null); setGone(true); }
    shown.current = next?.id ?? null;
  }, []);

  useEffect(() => {
    if (!on || !online) { shown.current = null; setOffer(null); setGone(false); return; }
    void look();
    const timer = setInterval(() => { if (AppState.currentState === "active") void look(); }, ROUTE_OFFER_POLL_MS);
    return () => clearInterval(timer);
  }, [look, on, online]);

  const answer = async (yes: boolean) => {
    if (!offer || answering.current) return;
    answering.current = true;
    setBusy(yes ? "yes" : "no");
    const result = await answerRouteOffer(offer.id, yes);
    answering.current = false;
    setBusy(null);
    if (result === "failed") { setError("That didn't go through. Tap again."); return; }
    if (result === "offline") { setError("You're not online. Go online to take stops."); return; }
    shown.current = null;
    setOffer(null);
    setGone(result === "gone" && yes);
    if (result !== "ok" || !yes) return;
    await useOps.getState().hydrate();
    router.navigate("/(drive)/manifest");
  };

  return (
    <Modal visible={(offer !== null || gone) && !other} animationType="slide" onRequestClose={() => setGone(false)} statusBarTranslucent>
      <ThemeProvider scheme={scheme} roomy>
        <SafeAreaProvider>
          {offer ? <Card key={offer.id} offer={offer} busy={busy} error={error} onAnswer={(yes) => void answer(yes)} /> : (
            <View className="flex-1 bg-bg items-center justify-center px-6" testID="route-offer-gone" accessibilityLiveRegion="polite">
              <Ionicons name="time-outline" size={40} color={colors.ink3} />
              <Text variant="title2" className="mt-4 text-center">These stops are gone</Text>
              <Text variant="body" className="mt-2 text-center text-ink-2">Your own route hasn't changed.</Text>
              <Button title="OK" variant="secondary" className="mt-6 self-stretch" testID="route-offer-gone-ok" onPress={() => setGone(false)} />
            </View>
          )}
        </SafeAreaProvider>
      </ThemeProvider>
    </Modal>
  );
}
