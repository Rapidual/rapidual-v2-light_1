import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Modal, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Button, Text, ThemeProvider, useBarEnd, useLargeText, useReduceMotion, useTheme } from "@rapidual/ui";
import { formatUsd } from "@/staff/lib/money";
import { useOffers, type OpenOffer } from "@/staff/store/offers";
import { useColors } from "@/theme/tokens";

const GONE_MS = 2500;
const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
const mi = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} mi`;

export const offerTitle = (o: Pick<OpenOffer, "leg" | "bags" | "city">) =>
  `${o.leg === "pickup" ? "Pick up" : "Return"} ${bagWord(o.bags)}${o.city ? ` in ${o.city}` : ""}`;
export const offerSpoken = (o: OpenOffer) =>
  `New trip. ${formatUsd(o.payCents)}. ${o.onRoute ? "Adds about" : "About"} ${Math.round(o.minutes)} minutes${o.onRoute ? " to your route" : ""}. ${offerTitle(o)}. ${Math.round(o.seconds)} seconds to answer.`;

/** Seconds left, once a second. */
function useCountdown(endsAt: number | undefined, onEnd: () => void) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (endsAt === undefined) return;
    const tick = () => {
      const s = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) onEnd();
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [endsAt, onEnd]);
  return left;
}

/** The time running down. It only pictures the server's clock, which is the one that counts. */
function TimeBar({ offer }: { offer: OpenOffer }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const [x] = useState(() => new Animated.Value(1));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const left = Math.max(0, offer.endsAt - Date.now());
    const now = offer.seconds > 0 ? Math.min(1, left / (offer.seconds * 1000)) : 0;
    x.setValue(now);
    if (reduce) return;
    const run = Animated.timing(x, { toValue: 0, duration: left, easing: Easing.linear, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [offer, reduce, x]);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 6, borderRadius: 3, backgroundColor: colors.surface2, overflow: "hidden" }}>
      <Animated.View style={{ height: 6, width, borderRadius: 3, backgroundColor: colors.primary, transform: [{ translateX: Animated.multiply(Animated.subtract(x, 1), width) }] }} />
    </View>
  );
}

function Fact({ icon, title, detail }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string }) {
  const colors = useColors();
  return (
    <View className="flex-row items-center py-3" accessible accessibilityLabel={`${title}. ${detail}`}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={20} color={colors.ink} />
      </View>
      <View className="flex-1 ml-3">
        <Text variant="headline">{title}</Text>
        <Text variant="footnote" className="mt-0.5">{detail}</Text>
      </View>
    </View>
  );
}

function OfferBody({ offer, onAccept }: { offer: OpenOffer; onAccept: () => void }) {
  const { busy, error, decline, runOut } = useOffers();
  const left = useCountdown(offer.endsAt, runOut);
  const bottom = useBarEnd();
  const large = useLargeText();
  useEffect(() => { AccessibilityInfo.announceForAccessibility(offerSpoken(offer)); }, [offer]);
  return (
    <View className="flex-1 bg-bg" testID="offer">
      <SafeAreaView edges={["top"]} className="flex-1">
        <ScrollView bounces={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 }}>
          <TimeBar offer={offer} />
          <View className="flex-row justify-between items-center mt-3" style={{ flexWrap: large ? "wrap" : "nowrap", gap: 8 }}>
            <Text variant="headline">New trip</Text>
            <Text variant="headline" testID="offer-seconds" accessibilityLabel={`${left} seconds left`}>{left}s</Text>
          </View>
          <View className="flex-1 justify-center py-6">
            <Text variant="metric" className="text-center" style={large ? undefined : { fontSize: 64, lineHeight: 72 }} testID="offer-pay">{formatUsd(offer.payCents)}</Text>
            <Text variant="body" className="text-center mt-1 text-ink-2">{offer.onRoute ? "Adds about" : "About"} {Math.round(offer.minutes)} min · {mi(offer.miles)}{offer.onRoute ? " to your route" : ""}</Text>
          </View>
          <View>
            <Fact icon="navigate" title={`${mi(offer.awayMiles)} from you`} detail="Straight-line distance to the first stop" />
            <Fact icon={offer.leg === "pickup" ? "basket" : "home"} title={offerTitle(offer)} detail={offer.leg === "pickup" ? "Then to WashHQ. You get the address when you accept." : "From WashHQ. You get the address when you accept."} />
            {offer.leaveAtDoor ? <Fact icon="moon" title={offer.leg === "pickup" ? "Bags are outside" : "Leave at the door"} detail="No need to knock" /> : null}
            <Text variant="footnote" className="text-center mt-3">Saying no never counts against you.</Text>
          </View>
        </ScrollView>
        <View className="px-5 pt-2" style={{ paddingBottom: bottom }}>
          {error ? <Text variant="body" className="text-danger mb-3 text-center" accessibilityRole="alert" testID="offer-error">{error}</Text> : null}
          <Button title="Accept" size="lg" testID="offer-accept" loading={busy === "accept"} disabled={busy === "decline"} onPress={onAccept} />
          <Button title="No thanks" variant="ghost" className="mt-1" testID="offer-decline" disabled={busy !== null} onPress={() => void decline()} />
        </View>
      </SafeAreaView>
    </View>
  );
}

/** Full screen, over whatever the driver is doing. It closes itself when the trip is gone. */
export function OfferSheet({ onAccept }: { onAccept: () => void }) {
  const colors = useColors();
  const { scheme } = useTheme();
  const offer = useOffers((s) => s.offer);
  const gone = useOffers((s) => s.gone);
  const dismiss = useOffers((s) => s.dismiss);
  useEffect(() => {
    if (!gone) return;
    const timer = setTimeout(dismiss, GONE_MS);
    return () => clearTimeout(timer);
  }, [dismiss, gone]);
  return (
    <Modal visible={offer !== null || gone} animationType="slide" onRequestClose={() => { if (gone) dismiss(); }} statusBarTranslucent>
      <ThemeProvider scheme={scheme} roomy>
        <SafeAreaProvider>
          {offer ? <OfferBody key={offer.id} offer={offer} onAccept={onAccept} /> : (
            <View className="flex-1 bg-bg items-center justify-center px-6" testID="offer-gone" accessibilityLiveRegion="polite">
              <Ionicons name="time-outline" size={40} color={colors.ink3} />
              <Text variant="title2" className="mt-4 text-center">This trip is gone</Text>
              <Text variant="body" className="mt-2 text-center text-ink-2">Stay online. We'll show you the next one.</Text>
              <Button title="OK" variant="secondary" className="mt-6 self-stretch" testID="offer-gone-ok" onPress={dismiss} />
            </View>
          )}
        </SafeAreaProvider>
      </ThemeProvider>
    </Modal>
  );
}
