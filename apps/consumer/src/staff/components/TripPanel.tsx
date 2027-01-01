import { useEffect, useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, Text } from "@rapidual/ui";
import { arriveAt, dropTrip, noBags, type Trip } from "@/staff/data/offers";
import { failure, success } from "@/staff/lib/haptics";
import { beatNow } from "@/staff/lib/location";
import { formatUsd } from "@/staff/lib/money";
import { useOps } from "@/staff/store/manifest";
import { useOffers } from "@/staff/store/offers";

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** Not there yet, so there's nothing to scan. */
export const needsArrival = (trip: Trip | undefined) => trip?.leg === "pickup" && (trip.state === "accepted" || trip.state === "en_route");

function useWait(trip: Trip) {
  const [left, setLeft] = useState(trip.waitSecondsLeft);
  useEffect(() => {
    if (trip.waitSecondsLeft === null) { setLeft(null); return; }
    const end = Date.now() + trip.waitSecondsLeft * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [trip.waitSecondsLeft]);
  return left;
}

/** What an on-demand trip adds to a stop: its pay, the wait at the door, and a way to hand it back. */
export function TripPanel({ trip, onError }: { trip: Trip; onError: (message: string | null) => void }) {
  const router = useRouter();
  const left = useWait(trip);
  const [asking, setAsking] = useState<"drop" | "empty" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async (work: () => Promise<{ message: string; hint: string } | null>) => {
    setBusy(true);
    const failed = await work();
    setBusy(false);
    if (failed) {
      failure();
      setError(failed.hint === "support" ? `You arrived without a location match, so support has to close this one. Call ${SUPPORT_PHONE}.` : failed.message);
      return;
    }
    success();
    setAsking(null);
    onError(null);
    // The stop is gone from the server. Leave before the screen notices.
    router.replace("/(drive)/manifest");
    await Promise.all([useOffers.getState().refresh(), useOps.getState().hydrate()]);
  };

  const waiting = trip.leg === "pickup" && trip.state === "arrived" && left !== null;
  return (
    <>
      <Card className="mt-4" testID="trip-panel">
        <Text variant="headline">{Number.isFinite(trip.payCents) ? `This trip pays ${formatUsd(trip.payCents)}` : "On-demand trip"}</Text>
        {trip.leaveAtDoor ? <Text variant="footnote" className="mt-1">{trip.leg === "pickup" ? "Bags are outside. No need to knock." : "Leave the bags at the door. No need to knock."}</Text> : null}
        {waiting ? (
          <View className="mt-3" testID="trip-wait">
            <Text variant="body">{left > 0 ? `No bags yet? Wait ${clock(left)} more.` : "You've waited five minutes."}</Text>
            <Button title="No bags here" variant="secondary" className="mt-3" testID="trip-no-bags" disabled={left > 0} onPress={() => { setError(null); setAsking("empty"); }} />
          </View>
        ) : null}
        {needsArrival(trip) ? <Button title="I can't make it" variant="ghost" className="mt-2" testID="trip-drop" onPress={() => { setError(null); setAsking("drop"); }} /> : null}
      </Card>
      <ConfirmSheet
        open={asking === "drop"} testID="trip-drop-sheet" title="Hand this trip back?" body="We'll find another driver. It doesn't count against you."
        confirmLabel="Hand it back" cancelLabel="Keep it" destructive busy={busy} error={error}
        onConfirm={() => void finish(() => dropTrip(trip.jobId))} onCancel={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "empty"} testID="trip-empty-sheet" title="End this pickup?" body={`Check the door and any note first. The customer pays a ${formatUsd(trip.waitFeeCents)} waiting fee, and it goes to you.`}
        confirmLabel="End pickup" cancelLabel="Keep waiting" destructive busy={busy} error={error}
        onConfirm={() => void finish(() => noBags(trip.jobId))} onCancel={() => setAsking(null)}
      />
    </>
  );
}

/** "I'm here". If the phone's location disagrees, they can say why and carry on. */
export function ArriveButton({ trip, onError }: { trip: Trip; onError: (message: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [far, setFar] = useState(false);
  const go = async (reason: string | null) => {
    setBusy(true);
    if (!reason) await beatNow();
    const failed = await arriveAt(trip.jobId, reason);
    if (!failed) await useOffers.getState().refresh();
    setBusy(false);
    setFar(failed?.hint === "far");
    if (failed) onError(failed.hint === "far" ? null : failed.message);
    else { success(); onError(null); }
  };
  return (
    <>
      <Button title="I'm here" testID="trip-arrive" loading={busy && !far} onPress={() => void go(null)} />
      <ConfirmSheet
        open={far} testID="trip-far" title="You don't look close enough yet" body="Your phone's location is more than 200 meters from the address. If you're at the door, you can carry on. We'll note that the location was off."
        confirmLabel="I'm at the door" cancelLabel="Not yet" busy={busy} onConfirm={() => void go("location was off")} onCancel={() => setFar(false)}
      />
    </>
  );
}
