import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Card, Text } from "@rapidual/ui";
import { TrackMap } from "@/components/map/TrackMap";
import { milesAway } from "@/components/onDemand/copy";
import { etaLabel } from "@/staff/route/plan";
import { fetchTracking, useShopPlus, type Tracking } from "@/shop/plus";

export const TRACK_MS = 10_000;

export function trackingWords(t: Tracking): string {
  if (!t.pickedUp) return `${t.driver} is picking up your order.`;
  if (t.ahead === 0) return `${t.driver} is on the way to you.`;
  return `${t.driver} has your order, with ${t.ahead} ${t.ahead === 1 ? "stop" : "stops"} before yours.`;
}

/** Who has it and when it's coming. The map shows once this door is the driver's next stop. */
export function OrderTracking({ orderId, moving }: { orderId: string; moving: boolean }) {
  const on = useShopPlus();
  const [t, setT] = useState<Tracking | null>(null);
  useEffect(() => {
    if (!on || !moving) { setT(null); return; }
    let current = true;
    const look = () => void fetchTracking(orderId).then((next) => { if (current && next !== undefined) setT(next); });
    look();
    const timer = setInterval(() => { if (AppState.currentState === "active") look(); }, TRACK_MS);
    return () => { current = false; clearInterval(timer); };
  }, [moving, on, orderId]);
  if (!t) return null;
  const eta = t.etaMin === null ? null : etaLabel(t.etaMin);
  return (
    <View className="mt-4" testID="shop-tracking">
      {t.at && t.door ? <View className="mb-3" accessible accessibilityRole="image" accessibilityLabel={`Map with ${t.driver} and your address`} testID="shop-tracking-map"><TrackMap path={[]} driver={t.at} destination={t.door} height={220} /></View> : null}
      <Card>
        <View accessibilityLiveRegion="polite">
          {eta ? <Text variant="title2" testID="shop-tracking-eta">About {eta}</Text> : null}
          <Text variant="body" className={eta ? "mt-1" : ""} testID="shop-tracking-words">{trackingWords(t)}</Text>
        </View>
        {t.vehicle || t.plate ? <Text variant="footnote" className="mt-1">{[t.vehicle, t.plate].filter(Boolean).join(" · ")}</Text> : null}
        {t.at && t.door ? <Text variant="footnote" className="mt-1">{milesAway(t.at, t.door)}</Text> : null}
      </Card>
    </View>
  );
}
