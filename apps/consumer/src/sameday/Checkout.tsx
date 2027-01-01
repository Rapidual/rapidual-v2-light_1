import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { randomUUID } from "expo-crypto";
import { useFocusEffect, useRouter } from "expo-router";
import type { Address } from "@rapidual/shared";
import { Button, Card, Input, Text, useTheme } from "@rapidual/ui";
import { addressInArea, canBookAddress } from "@/components/booking/model";
import { LoadState } from "@/components/LoadState";
import { Choice, PriceLine } from "@/components/OrderRows";
import { fetchAddresses } from "@/lib/addresses";
import { success } from "@/lib/haptics";
import { defaultSavedAddress } from "@/lib/homeAddress";
import { holdForSameDay } from "@/lib/payments";
import { useSwitch } from "@/lib/switches";
import { DESK_SEES, HANDOFF, PLAIN, doorNote, fetchDetails, saveDetails, useSavedOn } from "@/saved/data";
import { useCart } from "./cart";
import { cancelOrder, fetchQuote, type Quote, type Wanted } from "./data";
import { money, short } from "./parts";
import { useShop } from "./useSameDay";
import { dayWord, reasonFor, whenInside } from "./words";

/**
 * Where it goes, when, what it costs, and the button. The price is always the server's.
 * The cart decides where they sit: `body` scrolls with the items, and `bar` stays at the bottom.
 */
export function Checkout({ items, blocked, children }: { items: readonly Wanted[]; /** Something above has to be settled first. */ blocked: boolean; children: (parts: { body: ReactNode; bar: ReactNode }) => ReactNode }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { shop, run } = useShop();
  const { handoff, gateCode, note, bundle, door, setBundle } = useCart();
  const [addresses, setAddresses] = useState<Address[] | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(null), [choosing, setChoosing] = useState(false);
  const [quote, setQuote] = useState<{ for: string; value: Quote | null } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [tries, setTries] = useState(0);
  // One order, one id. A second tap or a retry after losing signal is the same order.
  const [requestId, setRequestId] = useState(randomUUID);
  const load = useCallback(() => { void fetchAddresses().then(setAddresses); }, []);
  useFocusEffect(load);
  const address = addresses ? addresses.find((a) => a.id === chosen) ?? defaultSavedAddress(addresses) : null;
  const usable = address && canBookAddress(address) ? address.id : null;
  const withLaundry = bundle && run !== null;
  // What's saved for this address goes in once, and they can still change it for this order.
  const savedOn = useSavedOn(), filled = useRef<string | null>(null), nothingSaved = useRef(false);
  useEffect(() => {
    if (!savedOn || !usable || filled.current === usable) return;
    const first = filled.current === null;
    filled.current = usable;
    void fetchDetails(usable).then((d) => {
      if (filled.current !== usable) return;
      nothingSaved.current = d === null;
      if (d) door({ handoff: d.handoff, gateCode: d.gateCode, note: doorNote(d) });
      // Another door's code is no use at this one.
      else if (d === null && !first) door({ handoff: "door", gateCode: "", note: "" });
    });
  }, [savedOn, usable, door]);

  // Only asked for when partner codes are on. The word stays after a no, so they can fix it.
  const codesOn = useSwitch("partner_codes");
  const [code, setCode] = useState<string | null>(null), [typing, setTyping] = useState<string | null>(null);
  const key = `${usable}|${tries}|${withLaundry}|${code ?? ""}|${items.map((i) => `${i.itemId}:${i.qty}`).join()}`;
  const latest = useRef(items);
  useEffect(() => { latest.current = items; });
  useEffect(() => {
    if (!usable) return;
    let current = true;
    // Tapping + three times asks once.
    const wait = setTimeout(() => void fetchQuote(usable, latest.current, withLaundry, code).then((value) => { if (current) setQuote({ for: key, value }); }), 300);
    return () => { current = false; clearTimeout(wait); };
  }, [usable, withLaundry, code, key]);
  const fresh = quote?.for === key ? quote.value : undefined, shown = fresh ?? quote?.value ?? null;

  const place = async () => {
    if (busy || !usable || !fresh || fresh.problem !== null) return;
    setBusy(true);
    setError(null);
    const held = await holdForSameDay({ requestId, addressId: usable, items: [...items], seenCents: fresh.holdCents, bundle: withLaundry, code: fresh.code, door: { handoff, gateCode: gateCode.trim(), note: note.trim() } });
    if (held.ok) {
      // The first time at this address, keep it for the next.
      if (savedOn && nothingSaved.current && (gateCode.trim() || note.trim() || handoff !== "door")) void saveDetails(usable, { ...PLAIN, handoff, gateCode: gateCode.trim(), note: note.trim() });
      useCart.getState().remove(items.map((i) => i.itemId));
      setBundle(false);
      success();
      router.replace(`/shop/order/${held.orderId}`);
      return;
    }
    // Nothing is held. Let that one go, so changing the cart starts a fresh one.
    if (held.orderId) {
      const problem = await cancelOrder(held.orderId);
      if (problem) {
        setBusy(false);
        setError(`${held.message} ${problem}`);
        return;
      }
    }
    setRequestId(randomUUID());
    setBusy(false);
    setError(held.message);
    if (held.code && !["canceled", "app"].includes(held.code)) setTries((n) => n + 1);
  };

  const only = (body: ReactNode) => <>{children({ body, bar: null })}</>;
  if (addresses === undefined) return only(<LoadState status="loading" what="your address" onRetry={load} testID="checkout-address" />);
  if (addresses === null) return only(<LoadState status="error" what="your address" onRetry={load} testID="checkout-address" />);
  if (!address || !usable) {
    return only(
      <Card testID="checkout-no-address">
        <Text variant="headline">Where should it go?</Text>
        {address ? <Text variant="body" className="mt-1">{addressInArea(address) ? `We couldn't check ${address.line1}. Add it again, and pick it from the list.` : `We don't deliver to ${address.line1} yet.`}</Text> : null}
        <Button title="Add an address" className="mt-3" onPress={() => router.push("/address/search")} testID="checkout-add-address" />
      </Card>,
    );
  }
  if (quote?.for === key && !fresh) return only(<LoadState status="error" what="the total" onRetry={() => setTries((n) => n + 1)} testID="checkout" />);
  if (!shown) return only(<LoadState status="loading" what="the total" onRetry={() => undefined} testID="checkout" />);
  const reason = blocked ? null : reasonFor(shown, shop.status === "ready" ? shop.data : null);
  const body = (
    <View>
      {run ? (
        <View className="mb-5" testID="checkout-when" accessibilityRole="radiogroup" accessibilityLabel="When should it arrive?">
          <Text variant="title2" accessibilityRole="header">When</Text>
          <Choice on={withLaundry} title={`With my laundry, ${dayWord(run.date)}`} detail="Same trip" price={short(run.feeCents)} onPress={() => setBundle(true)} testID="when-laundry" />
          <Choice on={!withLaundry} title="Today" price={short(run.usualCents)} onPress={() => setBundle(false)} testID="when-today" />
          {withLaundry && !shown.withLaundry && shown.problem === null ? <Text variant="footnote" className="mt-2" testID="when-off-route">One of these stores is out of the way, so delivery is the usual price.</Text> : null}
        </View>
      ) : null}
      <Text variant="title2" accessibilityRole="header">Deliver to</Text>
      <Pressable testID="checkout-address" onPress={() => setChoosing(!choosing)} accessibilityRole="button" accessibilityState={{ expanded: choosing }} accessibilityLabel={`${address.label}, ${address.line1}, ${address.city}. Change address`} className="flex-row items-center py-3" style={{ minHeight: 60 }}>
        <View className="flex-1 mr-3">
          <Text variant="headline">{address.line1}</Text>
          <Text variant="footnote" className="mt-0.5">{`${address.label} · ${address.city} ${address.zip}`}</Text>
        </View>
        <Ionicons name={choosing ? "chevron-up" : "chevron-down"} size={20} color={colors.ink3} />
      </Pressable>
      {choosing ? (
        <View className="mb-3">
          {addresses.filter(canBookAddress).map((a) => <Choice key={a.id} testID={`checkout-address-${a.id}`} on={a.id === address.id} title={a.line1} detail={`${a.label} · ${a.city} ${a.zip}`} onPress={() => { setChoosing(false); setChosen(a.id); }} />)}
          <Button title="Add an address" variant="ghost" className="mt-1" onPress={() => router.push("/address/search")} />
        </View>
      ) : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="How should we hand it over?">
        {HANDOFF.map((h) => <Choice key={h.key} on={handoff === h.key} title={h.title} onPress={() => door({ handoff: h.key })} testID={`handoff-${h.key}`} />)}
      </View>
      {handoff === "doorman" ? <Text variant="footnote" className="mt-2" testID="desk-sees">{DESK_SEES}</Text> : null}
      <Input className="mt-4" label="Gate code (optional)" value={gateCode} onChangeText={(v) => door({ gateCode: v })} maxLength={40} autoCorrect={false} autoCapitalize="characters" testID="checkout-gate" />
      <Input label="Note for the driver (optional)" value={note} onChangeText={(v) => door({ note: v })} placeholder="Unit, buzzer, where to park" maxLength={300} multiline testID="checkout-note" />
      <Card testID="checkout-price">
        <PriceLine label="Items" value={money(shown.itemsCents)} />
        <PriceLine label="Estimated tax" value={money(shown.taxCents)} />
        <PriceLine label={shown.withLaundry ? "Delivery, with laundry" : "Delivery"} value={money(shown.deliveryCents + shown.codeOffCents)} />
        {shown.code && shown.codeOffCents > 0 ? <PriceLine label={`${shown.code}, off delivery`} value={`−${money(shown.codeOffCents)}`} /> : null}
        <View className="border-t border-line mt-2 pt-2"><PriceLine strong label="Estimated total" value={money(shown.totalCents)} /></View>
        <Text variant="footnote" className="mt-2" testID="checkout-hold">{`We'll hold ${money(shown.holdCents)} on your card. That's ${money(shown.bufferCents)} extra in case a price changed. You pay the store's receipt plus delivery, and the rest is released.`}</Text>
      </Card>
      {!codesOn ? null : shown.code ? <Button title={`Take ${shown.code} off`} variant="ghost" size="md" className="mt-1" onPress={() => { setCode(null); setTyping(null); }} testID="checkout-code-off" />
        : typing === null ? <Button title="Add a code" variant="ghost" size="md" className="mt-1" onPress={() => setTyping("")} testID="checkout-code" /> : (
          <View className="mt-3">
            <Input label="Code" value={typing} onChangeText={(v) => { setTyping(v.toUpperCase()); if (code) setCode(null); }} autoCapitalize="characters" autoCorrect={false} maxLength={24} error={fresh?.codeSays ?? undefined} onSubmitEditing={() => { if (typing.trim()) setCode(typing.trim()); }} returnKeyType="done" testID="checkout-code-word" />
            <Button title="Use it" size="md" variant="secondary" disabled={!typing.trim()} loading={code !== null && !fresh} onPress={() => setCode(typing.trim())} testID="checkout-code-use" />
          </View>
        )}
      <Text variant="footnote" className="mt-3" testID="checkout-arrives">{`Arrives ${whenInside(shown.deliverOn, shown.withLaundry)}.`}</Text>
    </View>
  );
  const bar = (
    <View>
      {reason ? <Text variant="body" className="mb-3" accessibilityRole="alert" testID="checkout-reason">{reason}</Text> : null}
      {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="checkout-error">{error}</Text> : null}
      <Button title={`Place order, ${money(shown.totalCents)}`} priceOrEta loading={busy} testID="checkout-place" disabled={blocked || !fresh || fresh.problem !== null} onPress={() => void place()} />
    </View>
  );
  return <>{children({ body, bar })}</>;
}
