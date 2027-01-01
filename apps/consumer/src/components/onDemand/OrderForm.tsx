import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { dayLabel, SERVICE_END, type Address } from "@rapidual/shared";
import { Button, Card, Input, Text, useBarEnd, useTheme } from "@rapidual/ui";
import { canBookAddress } from "@/components/booking/model";
import { Choice, PriceLine as Line } from "@/components/OrderRows";
import { PromoCodeEntry } from "@/components/PromoCodeEntry";
import { BagStepper } from "@/components/order/BagStepper";
import type { OnDemandTerms, ReturnMode } from "@/data/onDemand";
import { cancelPickup, holdForPickup } from "@/lib/payments";
import { useOnDemandRules } from "@/hooks/useOnDemand";
import { usePromo } from "@/store/promo";
import { bagWord, cancelTerms, onDemandPrice, usd } from "./copy";
import { success, failure } from "@/lib/haptics";

/** Everything the customer agrees to, on one screen, with the whole price on the button. */
export function OrderForm({ addresses, address, onAddress, terms, initialBags, onHeld, onRefused }: {
  addresses: readonly Address[];
  address: Address;
  onAddress: (id: string) => void;
  terms: OnDemandTerms;
  initialBags: number;
  onHeld: () => void;
  /** The server said something changed: the price, the hours, or a pickup already on its way. */
  onRefused: () => void;
}) {
  const router = useRouter();
  const barEnd = useBarEnd();
  const { colors } = useTheme();
  const [bags, setBags] = useState(Math.min(terms.maxBags, Math.max(terms.minBags, initialBags)));
  const [handoff, setHandoff] = useState<"in_person" | "leave_at_door">("in_person");
  const [back, setBack] = useState<ReturnMode>("scheduled");
  const [note, setNote] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One request, one id. A second tap or a retry after losing signal is the same pickup.
  const [requestId, setRequestId] = useState(randomUUID);
  const rules = useOnDemandRules();
  // The one they put in on Home, or add here. One that does nothing at this many bags isn't sent.
  const { promo, checking, error: codeError, apply, clear } = usePromo();
  const code = promo?.rows[bags] ? promo : null;
  const price = onDemandPrice(bags, terms, back, code);

  const request = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const held = await holdForPickup({ requestId, addressId: address.id, bags, seenCents: price.totalCents, handoff, instructions: note.trim(), returnMode: back, promoCode: code?.code ?? null });
    if (held.ok) {
      if (code) clear();
      success();
      onHeld();
      return;
    }
    // Nothing is held. Let that request go, so changing the bags or the address starts a fresh one.
    if (held.jobId) await cancelPickup(held.jobId, 0);
    setRequestId(randomUUID());
    setBusy(false);
    setError(held.message);
    failure();
    // The code stopped working since they put it in. The price goes back to the usual one, and they can still request it.
    if (held.code === "code") { clear(); return; }
    if (held.code && !["canceled", "app"].includes(held.code)) onRefused();
  };

  return (
    <>
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="heading" className="mt-2">Pick up from</Text>
        <Pressable
          testID="now-address" onPress={() => setChoosing(!choosing)} accessibilityRole="button" accessibilityState={{ expanded: choosing }}
          accessibilityLabel={`${address.label}, ${address.line1}, ${address.city}. Change address`}
          className="flex-row items-center py-3" style={{ minHeight: 60 }}
        >
          <Ionicons name="location" size={22} color={colors.primary} />
          <View className="flex-1 mx-3">
            <Text variant="headline">{address.line1}</Text>
            <Text variant="footnote">{address.label} · {address.city} {address.zip}</Text>
          </View>
          <Ionicons name={choosing ? "chevron-up" : "chevron-down"} size={20} color={colors.ink3} />
        </Pressable>
        {choosing ? (
          <View testID="now-addresses">
            {addresses.filter(canBookAddress).map((a) => (
              <Choice key={a.id} testID={`now-address-${a.id}`} on={a.id === address.id} title={a.line1} detail={`${a.label} · ${a.city} ${a.zip}`} onPress={() => { setChoosing(false); onAddress(a.id); }} />
            ))}
            <Button title="Add an address" variant="ghost" className="mt-1" onPress={() => router.push("/address/search")} />
          </View>
        ) : null}

        <Text variant="heading" className="mt-5 mb-3">How many bags?</Text>
        <BagStepper bags={bags} onChange={setBags} min={terms.minBags} max={terms.maxBags} />
        <Text variant="footnote" className="text-center mt-2">{bagWord(terms.minBags)} at least, {terms.maxBags} at most</Text>

        <Text variant="heading" className="mt-6">How should we meet?</Text>
        <Choice testID="now-in-person" on={handoff === "in_person"} title="Hand them to the driver" onPress={() => setHandoff("in_person")} />
        <Choice testID="now-door" on={handoff === "leave_at_door"} title="Bags are outside my door" onPress={() => setHandoff("leave_at_door")} />
        <Input className="mt-3" label="Note for the driver (optional)" value={note} onChangeText={setNote} placeholder="Gate code, unit, where to park" maxLength={300} multiline testID="now-note" />

        <Text variant="heading" className="mt-6">How should it come back?</Text>
        <Choice testID="now-return-free" on={back === "scheduled"} title={`${dayLabel(terms.readyBy)}, by ${SERVICE_END}`} price="Free" detail="On our regular route" onPress={() => setBack("scheduled")} />
        <Choice testID="now-return-fast" on={back === "on_demand"} title="As soon as it's clean" price={`+${usd(terms.tripFeeCents)}`} detail="A driver brings it to you when it's ready" onPress={() => setBack("on_demand")} />

        <Card className="mt-6" testID="now-price">
          <Line label={bagWord(bags)} value={usd(price.bagCents)} />
          {price.offCents > 0 && code ? <Line label={`${code.code}, off your bags`} value={`−${usd(price.offCents)}`} /> : null}
          <Line label="Pickup trip" value={usd(price.tripCents)} />
          {price.returnCents > 0 ? <Line label="Return trip" value={usd(price.returnCents)} /> : null}
          {price.nightCents > 0 ? <Line label="Night fee" value={usd(price.nightCents)} /> : null}
          <View className="border-t border-line mt-2 pt-2"><Line strong label="Total" value={usd(price.totalCents)} /></View>
        </Card>
        <PromoCodeEntry applied={code} discountCents={price.offCents} checking={checking} error={codeError} onApply={apply} onClear={clear} />
        {promo && !code ? <Text variant="footnote" className="text-center mt-1">{`${promo.code} doesn't take anything off ${bagWord(bags)}.`}</Text> : null}
        <Text variant="footnote" className="mt-3">
          We hold {usd(price.totalCents)} on your card now. After WashHQ counts your bags, you pay for that count. {cancelTerms(rules)}
        </Text>
      </ScrollView>
      <View className="px-5 pt-3 border-t border-line bg-surface" style={{ paddingBottom: barEnd }}>
        {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="now-error">{error}</Text> : null}
        <Button title={`Request pickup · ${usd(price.totalCents)}`} testID="now-request" loading={busy} onPress={() => void request()} />
      </View>
    </>
  );
}
