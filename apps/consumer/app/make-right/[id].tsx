import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { dayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Stepper, Text, useTheme } from "@rapidual/ui";
import { cents } from "@/admin/orderWords";
import { careNews, usd } from "@/components/care/CareCard";
import { LoadState } from "@/components/LoadState";
import { Choice } from "@/components/OrderRows";
import { SupportCall } from "@/components/SupportCall";
import { askRefund, bookRewash, claimDamage, fetchCare, type Care } from "@/data/care";
import { useGoBack } from "@/hooks/useGoBack";
import { success } from "@/lib/haptics";
import { pickCustodyPhoto, uploadReportPhoto } from "@/lib/photos";
import { fetchPickupSlots, type PickupSlot } from "@/lib/pickupDays";

type Kind = "rewash" | "refund" | "damage";
const TITLE: Record<Kind, string> = { rewash: "Wash it again, free", refund: "Full refund", damage: "Something was damaged" };

/** A free rewash, a full refund, or a damage claim. The server decides what's allowed, and this says what it answers. */
export default function MakeRight() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ id: string; kind?: string }>();
  const id = String(params.id);
  const kind: Kind = params.kind === "refund" || params.kind === "damage" ? params.kind : "rewash";
  const goBack = useGoBack("/(tabs)/activity");
  const [care, setCare] = useState<Care | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [slots, setSlots] = useState<PickupSlot[] | null | undefined>(undefined);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<PickupSlot | null>(null);
  const [bags, setBags] = useState(1);
  const [note, setNote] = useState("");
  const [item, setItem] = useState("");
  const [worth, setWorth] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ title: string; body: string; orderId?: string } | null>(null);

  const load = useCallback(() => { setFailed(false); void fetchCare(id).then((c) => { if (c === undefined) setFailed(true); else setCare(c); }); }, [id]);
  useEffect(load, [load]);
  const addressId = care?.addressId ?? null;
  const loadDays = useCallback(() => {
    if (kind !== "rewash" || !addressId) return;
    setSlots(undefined);
    void fetchPickupSlots(addressId, 4).then((s) => { setSlots(s); setDay(s?.[0]?.serviceDate ?? null); });
  }, [addressId, kind]);
  useEffect(loadDays, [loadDays]);

  const amount = cents(worth);
  const allowed = care ? { rewash: care.canRewash, refund: care.canRefund, damage: care.canClaimDamage }[kind] : false;
  const ready = note.trim().length >= 2 && (kind === "rewash" ? slot !== null : kind === "damage" ? item.trim().length >= 2 && photo !== null && amount !== null && amount >= 100 && amount <= (care?.damageLeftCents ?? 0) : true);

  const send = async () => {
    if (!care || busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      let path: string | null = null;
      if (photo) {
        path = await uploadReportPhoto(id, photo);
        if (!path) { setError("Your photo didn't upload, so nothing was sent. Try again."); return; }
      }
      const answer = kind === "rewash" ? await bookRewash(id, slot!.startsAt, bags, note.trim(), path) : kind === "refund" ? await askRefund(id, note.trim(), path) : await claimDamage(id, item.trim(), amount!, note.trim(), path!);
      if (!answer.ok) {
        setError(answer.message);
        // Someone took that time, or the day moved on. Show what's open now.
        if (kind === "rewash") loadDays();
        return;
      }
      success();
      setDone(kind === "rewash"
        ? { title: "Your rewash is booked", body: `${dayLabel(slot!.startsAt)}, ${slot!.windowLabel}. Leave ${bags === 1 ? "the bag" : "the bags"} out like any pickup. There's nothing to pay.`, orderId: typeof answer.value === "string" ? answer.value : undefined }
        : kind === "refund" ? { title: "We got it", body: `We'll look at it and send you an answer. If it's yes, ${usd(care.refundCents)} goes back to the card you paid with.` }
          : { title: "We're sorry that happened", body: `We'll look at your photo and send you an answer about the ${item.trim()}.` });
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      // Its own screen, so it opens at the top and not where the form was scrolled to.
      <Screen key="done" scroll>
        <View className="items-center px-6 pt-24 pb-8" testID="right-done">
          <Ionicons name="checkmark-circle" size={64} color={colors.primary} />
          <Text variant="title" className="mt-4 text-center" accessibilityRole="header">{done.title}</Text>
          <Text variant="body" className="mt-2 text-center">{done.body}</Text>
          {done.orderId ? <Button title="See your pickup" className="mt-6 self-stretch" testID="right-see" onPress={() => router.replace(`/track?id=${done.orderId}`)} /> : null}
          <Button title="Done" variant={done.orderId ? "ghost" : "primary"} className="mt-3 self-stretch" testID="right-close" onPress={goBack} />
        </View>
      </Screen>
    );
  }

  const days = [...new Map((slots ?? []).map((s) => [s.serviceDate, s])).values()];
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title" accessibilityRole="header" className="flex-1">{TITLE[kind]}</Text>
      </View>
      {care === undefined ? <LoadState status={failed ? "error" : "loading"} what="this order" onRetry={load} testID="right" /> : !care || !allowed ? (
        <View testID="right-closed">
          <EmptyState icon={<Ionicons name="time-outline" size={32} color={colors.ink3} />} title="Not open for this order" body={(care && careNews(care)[0]) || "Call us and we'll see what we can do."} action={{ label: "Back", onPress: goBack }} />
          <SupportCall />
        </View>
      ) : (
        <View testID={`right-${kind}`}>
          {kind === "rewash" ? (
            <>
              <Text variant="heading" accessibilityRole="header">When should we come?</Text>
              {!slots ? <LoadState status={slots === null ? "error" : "loading"} what="pickup days" onRetry={loadDays} testID="right-days" /> : days.length === 0 ? <Text variant="body" className="mt-2">No days are open right now. Call us and we'll sort it out.</Text> : (
                <>
                  {days.map((d) => <Choice key={d.serviceDate} testID={`day-${d.serviceDate}`} on={day === d.serviceDate} title={dayLabel(d.serviceDate)} detail={d.returnDate ? `Back ${dayLabel(d.returnDate)}` : undefined} onPress={() => { setDay(d.serviceDate); setSlot(null); }} />)}
                  <Text variant="label" className="mt-5">What time?</Text>
                  {slots.filter((s) => s.serviceDate === day).map((s) => <Choice key={s.startsAt} testID={`slot-${s.windowLabel}`} on={slot?.startsAt === s.startsAt} title={s.windowLabel} onPress={() => setSlot(s)} />)}
                </>
              )}
              {care.bags > 1 ? (
                <Card className="mt-6"><Text variant="label" className="mb-3">How many bags are you sending back?</Text><Stepper testID="right-bags" value={bags} min={1} max={care.bags} onChange={setBags} label="Bags to send back" noun="bag" /></Card>
              ) : null}
            </>
          ) : null}
          {kind === "refund" ? <Text variant="body">If it isn't clean enough, you can have all {usd(care.refundCents)} back. A person looks at each one.</Text> : null}
          {kind === "damage" ? (
            <>
              <Text variant="body" className="mb-4">We cover up to {usd(care.damageLeftCents)} on this order. A person looks at each claim.</Text>
              <Input label="What was damaged?" placeholder="Blue wool coat" value={item} onChangeText={setItem} maxLength={80} testID="right-item" />
              <Input className="mt-4" label="What would it cost to replace?" placeholder="$0" value={worth} onChangeText={setWorth} keyboardType="decimal-pad" maxLength={7} testID="right-worth" />
              {amount !== null && amount > care.damageLeftCents ? <Text variant="footnote" className="mt-2 text-danger" accessibilityRole="alert">We cover up to {usd(care.damageLeftCents)} on this order.</Text> : null}
            </>
          ) : null}
          <Input className="mt-6" label={kind === "rewash" ? "What should we look for?" : kind === "refund" ? "What was wrong?" : "What happened?"} placeholder={kind === "rewash" ? "Stain on two white collars" : undefined} value={note} onChangeText={setNote} multiline maxLength={500} testID="right-note" />
          {photo ? (
            <View className="mt-4 flex-row items-center">
              <Image source={{ uri: photo }} style={{ width: 72, height: 72, borderRadius: 12 }} contentFit="cover" accessibilityLabel="Your photo" />
              <Button title="Remove photo" variant="ghost" size="md" className="ml-2" onPress={() => setPhoto(null)} testID="right-photo-remove" />
            </View>
          ) : <Button title={kind === "damage" ? "Add a photo" : "Add a photo (optional)"} variant="secondary" className="mt-4" testID="right-photo" onPress={() => void pickCustodyPhoto().then((uri) => { if (uri) setPhoto(uri); })} />}
          {error ? <Text variant="body" className="mt-4 text-danger" accessibilityRole="alert" testID="right-error">{error}</Text> : null}
          <Button title={kind === "rewash" ? "Book my free rewash" : kind === "refund" ? "Ask for my refund" : "Send my claim"} className="mt-6" disabled={!ready} loading={busy} onPress={() => void send()} testID="right-send" />
          <SupportCall />
        </View>
      )}
    </Screen>
  );
}
