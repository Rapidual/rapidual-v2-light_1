import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Card, Text } from "@rapidual/ui";
import { LiveMap } from "@/components/map/LiveMap";
import { arrivalWords } from "@/data/arrival";
import { QUIET_MS, useLiveSpot, useNow } from "@/hooks/useLiveSpot";
import { ocClockMinutes } from "@/staff/lib/ocDate";
import { useOnline } from "@/store/online";
import { fetchTracking, type Tracking as Heard } from "./data";

export const TRACK_MS = 10_000;
export function trackingWords(t: Heard): string {
  if (!t.pickedUp) return `${t.driver} is picking up your order.`;
  if (t.ahead === 0) return `${t.driver} is on the way.`;
  return `${t.driver} has your order, with ${t.ahead} ${t.ahead === 1 ? "stop" : "stops"} before yours.`;
}

/** Who has it and when it's coming. The driver joins the map once this door is their next stop. */
export function Tracking({ orderId, moving }: { orderId: string; moving: boolean }) {
  const [heard, setHeard] = useState<{ t: Heard | null; at: number } | null>(null);
  const t = heard?.t ?? null;
  const now = useNow(t !== null);
  const connected = useOnline((s) => s.online);
  const reachable = connected && heard !== null && now - heard.at < QUIET_MS;
  const spot = useLiveSpot(t ? orderId : null, t?.at ?? null, reachable, heard?.at);
  useEffect(() => {
    if (!moving) { setHeard(null); return; }
    let current = true;
    const look = () => void fetchTracking(orderId).then((next) => { if (current && next !== undefined) setHeard({ t: next, at: Date.now() }); });
    look();
    const timer = setInterval(() => { if (AppState.currentState === "active") look(); }, TRACK_MS);
    // Back from a locked phone: ask now, not at the next turn.
    const back = AppState.addEventListener("change", (s) => { if (s === "active") look(); });
    return () => { current = false; clearInterval(timer); back.remove(); };
  }, [moving, orderId]);
  if (!t) return null;
  const next = t.ahead === 0 && t.pickedUp;
  const when = arrivalWords(t.etaMin, ocClockMinutes(new Date(now)), next && reachable);
  return (
    <View className="mt-4" testID="order-tracking">
      {t.door ? <View className="mb-3"><LiveMap testID="order-tracking-map" live={spot} door={t.door} who={t.driver} next={t.ahead === 0} /></View> : null}
      <Card>
        <View accessibilityLiveRegion="polite">
          {when ? <Text variant="title2" testID="order-tracking-eta">{when.counting && when.detail ? `${when.value} away` : when.value}</Text> : null}
          <Text variant="body" className={when ? "mt-1" : ""} testID="order-tracking-words">{trackingWords(t)}</Text>
        </View>
        {t.vehicle || t.plate ? <Text variant="footnote" className="mt-1">{[t.vehicle, t.plate].filter(Boolean).join(" · ")}</Text> : null}
        {when?.detail ? <Text variant="footnote" className="mt-1">{when.detail}</Text> : null}
      </Card>
    </View>
  );
}
