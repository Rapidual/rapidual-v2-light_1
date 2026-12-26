import { useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { bagTierPrice, currency } from "@rapidual/utils";
import { dayLabel } from "@rapidual/shared";
import { BottomSheet, Button, Card, EtaText, PriceText, Text, useLargeText, useTheme } from "@rapidual/ui";
import { QtyPill } from "@/components/shop/ProductTile";
import { WindowEditor } from "@/components/booking/BookingFlow";
import { canBookAddress, matchingSlot, MAX_BAGS, PICKUP_WINDOWS, returnLabel, windowById, type WindowId } from "@/components/booking/model";
import { bookPickup } from "@/lib/bookPickup";
import { failure, success } from "@/lib/haptics";
import { pickupPrice } from "@/lib/promo";
import { useBooking } from "@/store/booking";
import { usePromo } from "@/store/promo";
import { useLaundryToo } from "./laundry";

/** The pickup booking would make right now: where, when, and whether it can. Null until there's one to offer. */
export function usePlannedPickup() {
  const { load, addresses, addressId, dateISO, windowId, days, slots } = useBooking();
  const address = addresses.find((a) => a.id === addressId) ?? null;
  const window = windowById(windowId);
  const slot = address && dateISO && window ? matchingSlot(slots, dateISO, window.label) : null;
  const open = Boolean(slot && days.some((d) => d.isoDate === dateISO && !d.full));
  if (load !== "ready" || !address || !slot || !open || !dateISO || !window || !canBookAddress(address)) return null;
  return { address, slot, when: `${dayLabel(dateISO)}, ${window.label}`, back: returnLabel(slot) };
}

/** In the cart: send laundry with it, or say how much is going. Nothing shows where we can't pick it up. */
export function LaundryInCart({ addressId }: { addressId: string | null }) {
  const bags = useLaundryToo((s) => s.bags);
  const setBags = useLaundryToo((s) => s.setBags);
  const load = useBooking((s) => s.load);
  const at = useBooking((s) => s.addressId);
  const promo = usePromo((s) => s.promo);
  const large = useLargeText();
  const plan = usePlannedPickup();
  const [choosing, setChoosing] = useState(false);
  useEffect(() => { useBooking.getState().warm(); }, []);
  // The laundry leaves from the door the order goes to.
  useEffect(() => { if (addressId && load === "ready" && at !== addressId) useBooking.getState().setAddress(addressId); }, [addressId, load, at]);
  // A slow answer isn't "no." What they already added stays on screen while it's asked again.
  if (!plan && (bags === null || load === "loading" || load === "idle")) return null;
  if (bags === null) {
    return (
      <Card className="mb-4" testID="laundry-offer">
        <View className="flex-row items-center">
          <Mark />
          <View className="flex-1 ml-3">
            <Text variant="headline">Send your laundry too</Text>
            <Text variant="footnote" className="mt-0.5">{`${currency(bagTierPrice(1)).replace(".00", "")} a bag, less with more. Pickup ${plan!.when}`}</Text>
          </View>
        </View>
        <Button title="Add laundry" variant="secondary" size="md" className="mt-3" onPress={() => { success(); setBags(Math.min(MAX_BAGS, useBooking.getState().bagCount ?? 1)); }} testID="laundry-add" />
      </Card>
    );
  }
  const quote = pickupPrice(bags, promo);
  const each = bags === 1 ? "1 bag" : `${bags} bags at ${currency(quote.tierCents / 100)} each`;
  return (
    <Card className="mb-4" testID="laundry-in-cart">
      <View className={large ? "" : "flex-row items-center"} style={{ gap: large ? 8 : 0 }}>
        {large ? null : <Mark />}
        <View className={large ? "" : "flex-1 mx-3"}>
          <Text variant="headline">Laundry pickup</Text>
          <PriceText variant="headline" className="mt-0.5">{`${currency(quote.amountCents / 100)} est.`}</PriceText>
        </View>
        <QtyPill qty={bags} most={MAX_BAGS} name="Laundry bags" onChange={(n) => setBags(n === 0 ? null : n)} testID="laundry-bags" />
      </View>
      {plan ? <EtaText variant="body" className="mt-3">{plan.when}</EtaText> : <Text variant="body" className="mt-3 text-danger" accessibilityRole="alert" testID="laundry-no-day">No pickup day is open here right now.</Text>}
      <Text variant="footnote" className="mt-0.5">{[plan?.back, `${each}. You pay after we count.`].filter(Boolean).join(" · ")}</Text>
      <Button title="Change day" variant="secondary" size="md" className="mt-3" onPress={() => setChoosing(true)} testID="laundry-when" />
      <PickWindow open={choosing} onClose={() => setChoosing(false)} />
    </Card>
  );
}

function Mark() {
  const { colors } = useTheme();
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="items-center justify-center bg-primary-soft" style={{ width: 48, height: 48, borderRadius: 14 }}><Ionicons name="shirt" size={22} color={colors.primary} /></View>;
}

function PickWindow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dateISO = useBooking((s) => s.dateISO), windowId = useBooking((s) => s.windowId), slots = useBooking((s) => s.slots);
  const [date, setDate] = useState(dateISO);
  const [window, setWindow] = useState<WindowId | null>(windowId);
  useEffect(() => { if (open) { setDate(dateISO); setWindow(windowId); } }, [open, dateISO, windowId]);
  const fits = Boolean(date && window && matchingSlot(slots, date, windowById(window)?.label ?? ""));
  return (
    <BottomSheet
      open={open} onClose={onClose} closeLabel="Keep the day you had" testID="laundry-window"
      footer={<Button title={fits ? `Use ${dayLabel(date!)}, ${windowById(window)?.label ?? ""}` : "Pick a window"} priceOrEta disabled={!fits} onPress={() => { if (date && window) useBooking.getState().setWhen(date, window); onClose(); }} testID="laundry-window-use" />}
    >
      <Text variant="title2" accessibilityRole="header" className="mb-4">When should we pick it up?</Text>
      <WindowEditor
        dateISO={date} windowId={window} onWindow={setWindow} onAddress={onClose}
        onDate={(iso) => {
          setDate(iso);
          const offered = PICKUP_WINDOWS.filter((w) => slots.some((slot) => slot.serviceDate === iso && slot.windowLabel === w.label));
          if (!offered.some((w) => w.id === window)) setWindow(offered[0]?.id ?? null);
        }}
      />
    </BottomSheet>
  );
}

/** On the order they just placed: books the laundry that was in the cart with it, and says how that went. */
export function LaundryAfter({ orderId }: { orderId: string }) {
  const router = useRouter();
  const after = useLaundryToo((s) => (s.after?.orderId === orderId ? s.after : null));
  const plan = usePlannedPickup();
  const load = useBooking((s) => s.load);
  const [state, setState] = useState<{ is: "waiting" | "booking" } | { is: "booked"; when: string } | { is: "failed"; title: string; body: string }>({ is: "waiting" });
  const book = async () => {
    if (!after || !plan) return;
    useLaundryToo.getState().take();
    setState({ is: "booking" });
    try {
      const said = await bookPickup({ address: plan.address, slot: plan.slot, bagCount: after.bags });
      if (!said.ok) { failure(); setState({ is: "failed", title: said.title, body: said.body }); return; }
      success();
      setState({ is: "booked", when: plan.when });
      useLaundryToo.getState().settle();
      AccessibilityInfo.announceForAccessibility(`Your laundry pickup is booked, ${plan.when}`);
    } catch {
      failure();
      setState({ is: "failed", title: "Your laundry isn't booked yet", body: "Something went wrong. Try again. You won't be booked twice." });
    }
  };
  useEffect(() => { useBooking.getState().warm(); }, []);
  const due = Boolean(after && plan && useLaundryToo.getState().now === orderId);
  useEffect(() => { if (due) void book(); }, [due]); // eslint-disable-line react-hooks/exhaustive-deps
  if (state.is === "booked") {
    return (
      <Card className="mt-4" testID="laundry-booked">
        <View className="flex-row items-center">
          <Mark />
          <View className="flex-1 ml-3">
            <Text variant="headline">Laundry pickup booked</Text>
            <EtaText variant="footnote" className="mt-0.5">{state.when}</EtaText>
          </View>
        </View>
        <Text variant="body" className="mt-3">Leave your bags at the door. You pay after we count them.</Text>
      </Card>
    );
  }
  if (!after) return null;
  if (state.is === "booking" || (state.is === "waiting" && load === "loading")) {
    return <Card className="mt-4 flex-row items-center" testID="laundry-booking"><ActivityIndicator /><Text variant="body" className="ml-3 flex-1">Booking your laundry pickup</Text></Card>;
  }
  const n = `${after.bags} ${after.bags === 1 ? "bag" : "bags"}`;
  return (
    <Card className="mt-4" testID="laundry-not-booked">
      <Text variant="headline" accessibilityRole={state.is === "failed" ? "alert" : undefined}>{state.is === "failed" ? state.title : "Your laundry isn't booked yet"}</Text>
      <Text variant="body" className="mt-1">{state.is === "failed" ? state.body : plan ? `${n}, ${plan.when}. Your store order is fine.` : `Your store order is fine. Pick a day for your ${n}.`}</Text>
      {plan ? <Button title="Book the pickup" className="mt-4" onPress={() => void book()} testID="laundry-book" />
        : <Button title="Pick a day" className="mt-4" onPress={() => { useLaundryToo.getState().settle(); router.push({ pathname: "/schedule", params: { bags: String(after.bags) } }); }} testID="laundry-pick-day" />}
      <Button title="No laundry this time" variant="ghost" size="md" className="mt-1" onPress={() => useLaundryToo.getState().settle()} testID="laundry-skip" />
    </Card>
  );
}
