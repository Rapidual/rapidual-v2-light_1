import type { Address } from "@rapidual/shared";
import { cancelOrder, createLaundryOrder, fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { DEFAULT_PREFERENCES } from "@/lib/defaults";
import { presentSavePaymentMethod, saveKnownCard } from "@/lib/payments";
import type { PickupSlot } from "@/lib/pickupDays";
import { isCodeProblem, pickupPrice } from "@/lib/promo";
import { checkServiceArea } from "@/lib/serviceAreaCheck";
import { useActivity } from "@/store/activity";
import { useBooking } from "@/store/booking";
import { useImpact } from "@/store/impact";
import { usePromo } from "@/store/promo";

export type PickupBooked = { ok: true; orderId: string } | { ok: false; title: string; body: string; /** What to say out loud, when it isn't the title and body. */ say?: string; /** An older charge that has to be settled first. */ unpaid?: UnpaidCharge };

/**
 * Books a scheduled pickup and saves the card for it, from the booking screen or beside a store order.
 * Never reports a booking the server didn't confirm, and never leaves one behind that has no card.
 */
export async function bookPickup({ address, slot, bagCount }: { address: Address; slot: PickupSlot; bagCount: number }): Promise<PickupBooked> {
  if (useBooking.getState().cardLoad === "error" && (await useBooking.getState().refreshCard()) === "error") {
    return { ok: false, title: "Couldn't load your card", body: "Nothing was booked. Check your connection and try again." };
  }
  const held = await fetchUnpaidCharge();
  if (held?.blockBooking) return { ok: false, title: "Payment needed", body: "Payment needed before another pickup can be scheduled.", unpaid: held };
  const area = await checkServiceArea(address.zip, address.lat, address.lng);
  if (!area.ok || !area.inServiceArea) {
    return { ok: false, title: "We couldn't book that pickup", body: area.ok ? "This address isn't in our service area yet." : "We couldn't check your area. Try again." };
  }
  const quote = pickupPrice(bagCount, usePromo.getState().promo);
  let orderId = useBooking.getState().pendingOrderId;
  if (!orderId) {
    const { bookingId, settle } = useBooking.getState();
    const booked = await createLaundryOrder({
      id: bookingId(JSON.stringify([address.id, slot.startsAt, bagCount, quote.promo?.code ?? null])),
      bagCount,
      perBag: quote.tierCents / 100,
      scheduledForISO: slot.startsAt,
      routeId: slot.routeId ?? address.routeId ?? null,
      addressId: address.id,
      preferences: { ...DEFAULT_PREFERENCES },
      promoCode: quote.promo?.code ?? null,
    });
    settle(booked.unsure === true);
    if (!booked.id) {
      // Used, ended, or used up since it was applied here. Take it off, so the price on screen is the one they'd pay.
      const used = isCodeProblem(booked.message);
      if (used) usePromo.getState().clear();
      return { ok: false, title: "We couldn't book that pickup", body: used ? `${booked.message} We took it off. Check the new price and try again.` : booked.message ?? "Nothing was booked. Try again.", say: "We couldn't book that pickup" };
    }
    orderId = booked.id;
    useBooking.getState().setPendingOrderId(orderId);
  }
  // Read it now: the card may have loaded a moment ago.
  const saved = useBooking.getState().card;
  const pay = saved ? await saveKnownCard(orderId, saved.id) : await presentSavePaymentMethod(orderId);
  if (!pay.ok) {
    let removed = false;
    try {
      removed = await cancelOrder(orderId);
    } catch {
      removed = false;
    }
    if (!removed) {
      return { ok: false, title: "This pickup is still in Upcoming", body: "Your card wasn't saved, and we couldn't remove the pickup. Try again.", say: "This pickup is still in Upcoming. Try again." };
    }
    useBooking.getState().setPendingOrderId(null);
    return /cancel/i.test(pay.message)
      ? { ok: false, title: "Card wasn't saved", body: "You canceled card setup. This pickup isn't booked." }
      : { ok: false, title: "Couldn't save your card", body: /isn't booked/i.test(pay.message) ? pay.message : `${pay.message} This pickup isn't booked.` };
  }
  // It's theirs now. Left here, the next booking would take it for one they gave up on, and remove it.
  useBooking.getState().setPendingOrderId(null);
  // It's booked. Nothing that only freshens a screen may say otherwise.
  try {
    // The order carries the code now. The next booking starts without it.
    usePromo.getState().clear();
    void useImpact.getState().hydrate();
    // The new pickup is in Orders, and the offer they used is gone, before they look.
    void useActivity.getState().hydrate();
    void usePromo.getState().hydrateOffers();
  } catch {
    // They load again the next time they're opened.
  }
  return { ok: true, orderId };
}
