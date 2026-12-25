import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import type { Address } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, Text, useBarEnd, useTheme } from "@rapidual/ui";
import { PushAsk } from "@/components/PushAsk";
import { SupportCall } from "@/components/SupportCall";
import { LiveMap } from "@/components/map/LiveMap";
import { arrivalWords } from "@/data/arrival";
import { useLiveSpot, useNow } from "@/hooks/useLiveSpot";
import { ocClockMinutes } from "@/staff/lib/ocDate";
import { useOnline } from "@/store/online";
import { cancelQuote, keepLooking, type Job, type JobDriver } from "@/data/onDemand";
import { useLaundryTracking } from "@/data/laundryTracking";
import { useOnDemandRules } from "@/hooks/useOnDemand";
import { success } from "@/lib/haptics";
import { cancelPickup, confirmPickupHold } from "@/lib/payments";
import { liveCopy, usd } from "./copy";

const OVER = ["canceled", "expired"];

/** From "Finding your driver" to the driver at the door, and how it ended if it didn't get that far. */
export function LivePickup({ job, driver, address, stale, onChange, onStartOver }: {
  job: Job;
  driver: JobDriver | null;
  address: Address | null;
  /** The last read failed, so this may be old. */
  stale: boolean;
  onChange: () => Promise<void>;
  onStartOver: () => void;
}) {
  const router = useRouter();
  const barEnd = useBarEnd();
  const { colors } = useTheme();
  const { title, body } = liveCopy(job, driver, useOnDemandRules());
  const { tracking } = useLaundryTracking(["accepted", "en_route"].includes(job.state) ? job.orderId : null);
  const connected = useOnline((s) => s.online);
  const reachable = connected && !stale;
  const moving = ["accepted", "en_route", "arrived"].includes(job.state);
  const now = useNow(moving);
  const spot = useLiveSpot(moving ? job.id : null, driver?.at ?? null, reachable, driver);
  const when = job.state === "arrived" ? null : arrivalWords(tracking?.etaMin ?? null, ocClockMinutes(new Date(now)), job.state === "en_route" && tracking?.ahead === 0 && reachable);
  const eta = when ? (when.counting && when.detail ? `About ${when.value} away` : when.value) : null;
  const [busy, setBusy] = useState<"cancel" | "look" | "card" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fee, setFee] = useState<number | null>(null);
  const over = OVER.includes(job.state);

  // Felt in a pocket: someone is coming.
  const before = useRef(job.state);
  useEffect(() => {
    if (["requested", "offering", "no_driver"].includes(before.current) && job.state === "accepted") success();
    before.current = job.state;
  }, [job.state]);
  useEffect(() => { AccessibilityInfo.announceForAccessibility(title); }, [title]);
  // The app closed between the card and our server hearing about it. Ask once more.
  useEffect(() => { if (job.state === "requested") void confirmPickupHold(job.id).then((ok) => { if (ok) void onChange(); }); }, [job.id, job.state, onChange]);

  const askToCancel = async () => {
    setBusy("cancel");
    setMessage(null);
    const quote = await cancelQuote(job.id);
    setBusy(null);
    if (quote === null) setMessage("We couldn't check the cancel fee. Try again.");
    else setFee(quote);
  };
  const cancel = async (then?: () => void) => {
    setBusy("cancel");
    const done = await cancelPickup(job.id, fee ?? 0);
    await onChange();
    setBusy(null);
    if (done.ok) {
      setFee(null);
      then?.();
    } else if (done.feeCents !== null) {
      setFee(done.feeCents);
      setMessage("The fee changed while you were deciding. Check it before you cancel.");
    } else {
      setFee(null);
      setMessage(done.message);
    }
  };
  const look = async () => {
    setBusy("look");
    const ok = await keepLooking(job.id);
    await onChange();
    setBusy(null);
    setMessage(ok ? null : "That didn't go through. Try again.");
  };

  return (
    <>
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, flexGrow: 1 }} showsVerticalScrollIndicator={false}>
        {driver && moving && address ? <LiveMap testID="now-map" live={spot} door={address} who={driver.firstName} next height={260} /> : null}
        <View className={`items-center ${driver ? "pt-6" : "pt-14"}`} accessibilityLiveRegion="polite">
          {job.state === "offering" || job.state === "requested" ? <ActivityIndicator size="large" color={colors.primary} />
            : driver ? null : <Ionicons name={over ? "checkmark-circle-outline" : job.state === "no_driver" ? "moon-outline" : "car-outline"} size={44} color={colors.primary} />}
          <Text variant="title2" className="mt-4 text-center" testID="now-title" accessibilityRole="header">{title}</Text>
          {eta ? <Text variant="headline" className="mt-2 text-center" testID="now-eta">{eta}</Text> : null}
          <Text variant="body" className="mt-2 text-center text-ink-2" testID="now-body">{body}</Text>
        </View>
        {driver ? (
          <Card className="mt-6" testID="now-driver">
            {driver.vehicle || driver.plate ? <Text variant="headline" className="mb-1">{[driver.vehicle, driver.plate].filter(Boolean).join(" · ")}</Text> : null}
            <Text variant="body" testID="now-where">{job.state === "arrived" ? "At your address" : when?.detail ?? (job.state === "accepted" ? "Getting ready to leave" : "On the way to you")}</Text>
          </Card>
        ) : null}
        {over ? null : <PushAsk title="We'll tell you the moment you have a driver." style={{ marginTop: 16 }} />}
        {!over && job.totalCents !== null ? <Text variant="footnote" className="mt-4 text-center">{usd(job.totalCents)} is held on your card. You pay after WashHQ counts your bags.</Text> : null}
        {stale ? <Text variant="footnote" className="mt-3 text-center" testID="now-stale">You're offline. This may be out of date.</Text> : null}
        {message && fee === null ? <Text variant="body" className="mt-4 text-danger text-center" accessibilityRole="alert" testID="now-message">{message}</Text> : null}
        {driver ? <View className="mt-4"><SupportCall /></View> : null}
      </ScrollView>
      <View className="px-5 pt-3 border-t border-line bg-surface" style={{ paddingBottom: barEnd }}>
        {over ? (
          <>
            <Button title="Schedule a pickup" testID="now-schedule" onPress={() => router.replace("/schedule")} />
            <Button title="Try again" variant="ghost" className="mt-1" testID="now-again" onPress={onStartOver} />
          </>
        ) : job.state === "no_driver" ? (
          <>
            <Button title="Keep looking" testID="now-look" loading={busy === "look"} disabled={busy === "cancel"} onPress={() => void look()} />
            <Button title="Schedule instead" variant="secondary" className="mt-3" testID="now-instead" loading={busy === "cancel"} disabled={busy === "look"} onPress={() => void cancel(() => router.replace("/schedule"))} />
          </>
        ) : (
          <Button title="Cancel pickup" variant="secondary" testID="now-cancel" loading={busy === "cancel" && fee === null} onPress={() => void askToCancel()} />
        )}
      </View>
      <ConfirmSheet
        open={fee !== null} testID="now-cancel-sheet" title="Cancel this pickup?"
        body={fee ? `Your driver has already spent time on this trip, so there's a ${usd(fee)} fee. All of it goes to them. The rest of your hold is released.` : "It's free. The hold on your card is released."}
        confirmLabel={fee ? `Cancel for ${usd(fee)}` : "Cancel pickup"} cancelLabel="Keep my pickup" destructive busy={busy === "cancel"} error={message}
        onConfirm={() => void cancel()} onCancel={() => { setFee(null); setMessage(null); }}
      />
    </>
  );
}
