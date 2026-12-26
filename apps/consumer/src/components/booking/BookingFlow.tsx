import { PushAsk } from "@/components/PushAsk";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { View, Pressable, ScrollView, AccessibilityInfo, Platform } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import * as Calendar from "expo-calendar";
import * as Haptics from "expo-haptics";
import { dayLabel, longDayLabel, SERVICE_HOURS, shortDayLabel } from "@rapidual/shared";
import { Button, EmptyState, EtaText, PriceText, Text, useTheme, useBarEnd, useLargeText } from "@rapidual/ui";
import { PROMO_USED, pickupPrice } from "@/lib/promo";
import { usePromo } from "@/store/promo";
import { useBooking } from "@/store/booking";
import { useAbandoned } from "@/store/abandoned";
import { createLaundryOrder, cancelOrder, fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { presentAddCard, presentSavePaymentMethod, saveKnownCard, fixUnpaidCharge } from "@/lib/payments";
import { SupportCall } from "@/components/SupportCall";
import { BlockedBooking } from "@/components/PaymentNeeded";
import { DEFAULT_PREFERENCES } from "@/lib/defaults";
import { checkServiceArea } from "@/lib/serviceAreaCheck";
import { useAddressDraft } from "@/store/addressDraft";
import { useActivity } from "@/store/activity";
import { useImpact } from "@/store/impact";
import {
  addressInArea,
  canBookAddress,
  isSavedAddressId,
  matchingSlot,
  MAX_BAGS,
  money,
  nextBagLine,
  PICKUP_WINDOWS,
  priceView,
  closedDatesLine,
  returnLabel,
  returnNote,
  type ReturnInfo,
  spokenMoney,
  windowById,
  windowStartLabel,
  type WindowId,
} from "./model";

export function BookingFlow({
  onClose,
  initialBags = null,
  promoCode = null,
}: {
  onClose: () => void;
  /** Bag count from the Home route. Null keeps the saved-order default. */
  initialBags?: number | null;
  /** Code from the Home route or a link. The server checks it before it changes the price. */
  promoCode?: string | null;
}) {
  const barEnd = useBarEnd();
  const router = useRouter();
  const { colors } = useTheme();
  const load = useBooking((s) => s.load);
  const refresh = useBooking((s) => s.refresh);
  // Booking always opens on the pickup itself, not on "You're booked" from the last one.
  const [fresh, setFresh] = useState(false);
  useLayoutEffect(() => { if (useBooking.getState().step === "done") useBooking.getState().setStep("review"); setFresh(true); }, []);
  const lastStep = useBooking((s) => s.step);
  const step = lastStep === "done" && !fresh ? "review" : lastStep;
  const setStep = useBooking((s) => s.setStep);
  const addresses = useBooking((s) => s.addresses);
  const addressId = useBooking((s) => s.addressId);
  const dateISO = useBooking((s) => s.dateISO);
  const windowId = useBooking((s) => s.windowId);
  const bagCount = useBooking((s) => s.bagCount);
  const days = useBooking((s) => s.days);
  const slots = useBooking((s) => s.slots);
  const bagsMatchLast = useBooking((s) => s.bagsMatchLast);
  const card = useBooking((s) => s.card);
  const cardLoad = useBooking((s) => s.cardLoad);
  const refreshCard = useBooking((s) => s.refreshCard);
  const daysLoad = useBooking((s) => s.daysLoad);
  const setAddress = useBooking((s) => s.setAddress);
  const setWhen = useBooking((s) => s.setWhen);
  const setBags = useBooking((s) => s.setBags);
  const pendingOrderId = useBooking((s) => s.pendingOrderId);
  const setPendingOrderId = useBooking((s) => s.setPendingOrderId);
  const [draftAddress, setDraftAddress] = useState<string | null>(addressId);
  const [draftDate, setDraftDate] = useState<string | null>(dateISO);
  const [draftWindow, setDraftWindow] = useState<WindowId | null>(windowId);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState<{ title: string; body: string } | null>(null);
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [unpaid, setUnpaid] = useState<UnpaidCharge | null>(null);
  const [fixing, setFixing] = useState(false);
  const appliedRouteBags = useRef<number | null>(null);
  const promo = usePromo((s) => s.promo);
  const checkingPromo = usePromo((s) => s.checking);
  const promoError = usePromo((s) => s.error);
  const applyPromo = usePromo((s) => s.apply);
  const askedPromo = useRef<string | null>(null);
  useEffect(() => {
    if (!promoCode || askedPromo.current === promoCode) return;
    askedPromo.current = promoCode;
    if (usePromo.getState().promo?.code !== promoCode.toUpperCase()) void applyPromo(promoCode);
  }, [promoCode, applyPromo]);

  useEffect(() => {
    void fetchUnpaidCharge().then(setUnpaid);
  }, []);

  useEffect(() => {
    if (initialBags != null && appliedRouteBags.current !== initialBags) {
      appliedRouteBags.current = initialBags;
      setBags(initialBags);
    }
    void refresh();
  }, [refresh, initialBags, setBags]);

  useEffect(() => {
    if (load !== "loading") {
      setShowSkeleton(false);
      return;
    }
    const timer = setTimeout(() => setShowSkeleton(true), 250);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    setDraftAddress(addressId);
    setDraftDate(dateISO);
    setDraftWindow(windowId);
  }, [addressId, dateISO, windowId, step]);

  const address = addresses.find((a) => a.id === addressId) ?? null;
  const window = windowById(windowId);
  const chosenSlot = address && dateISO && window
    ? matchingSlot(slots, dateISO, window.label)
    : null;
  const dateOpen = Boolean(dateISO && days.some((day) => day.isoDate === dateISO && !day.full) && chosenSlot);
  const ready = Boolean(
    address && isSavedAddressId(address.id) && canBookAddress(address) && dateOpen && window && bagCount,
  );
  const price = bagCount ? priceView(bagCount) : null;
  const quoted = bagCount ? pickupPrice(bagCount, promo) : null;
  const returning = dateISO ? returnInfo(slots, dateISO) : null;
  const back = returning ? returnLabel(returning) : null;
  const lateNote = returning ? returnNote(returning) : null;

  const confirming = useRef(false);
  const confirm = async () => {
    // The button dims a moment after the tap. A second tap in between must not book again.
    if (confirming.current) return;
    confirming.current = true;
    try {
      await book();
    } catch {
      setSubmitting(false);
      setConfirmError({ title: "We couldn't book that pickup", body: "Something went wrong. Try again. You won't be booked twice." });
    } finally {
      confirming.current = false;
    }
  };
  const book = async () => {
    if (!address || !dateISO || !window || !bagCount || !isSavedAddressId(address.id) || !canBookAddress(address) || !chosenSlot) return;
    if (cardLoad === "error") {
      // Ask again before stopping them. Most of the time this is all it takes.
      setSubmitting(true);
      const again = await refreshCard();
      setSubmitting(false);
      if (again === "error") {
        setConfirmError({
          title: "Couldn't load your card",
          body: "Nothing was booked. Check your connection and try again.",
        });
        return;
      }
    }
    setSubmitting(true);
    const held = await fetchUnpaidCharge();
    if (held?.blockBooking) {
      setSubmitting(false);
      setUnpaid(held);
      setConfirmError({
        title: "Payment needed",
        body: "Payment needed before another pickup can be scheduled.",
      });
      return;
    }
    setConfirmError(null);
    const area = await checkServiceArea(address.zip, address.lat, address.lng);
    if (!area.ok || !area.inServiceArea) {
      setConfirmError({
        title: "We couldn't book that pickup",
        body: area.ok ? "This address isn't in our service area yet." : "We couldn't check your area. Try again.",
      });
      setSubmitting(false);
      return;
    }
    const quote = pickupPrice(bagCount, promo);
    const when = chosenSlot.startsAt;
    let orderId = pendingOrderId;
    if (!orderId) {
      const { bookingId, settle } = useBooking.getState();
      const booked = await createLaundryOrder({
        id: bookingId(JSON.stringify([address.id, when, bagCount, quote.promo?.code ?? null])),
        bagCount,
        perBag: quote.tierCents / 100,
        scheduledForISO: when,
        routeId: chosenSlot.routeId ?? address.routeId ?? null,
        addressId: address.id,
        preferences: { ...DEFAULT_PREFERENCES },
        promoCode: quote.promo?.code ?? null,
      });
      settle(booked.unsure === true);
      if (!booked.id) {
        // Used on another pickup since it was applied here. Take it off, so the price on screen is the one they'd pay.
        const used = booked.message === PROMO_USED;
        if (used) usePromo.getState().clear();
        setConfirmError({
          title: "We couldn't book that pickup",
          body: used ? `${PROMO_USED} We took it off. Check the new price and try again.` : booked.message ?? "Nothing was booked. Try again.",
        });
        setSubmitting(false);
        AccessibilityInfo.announceForAccessibility("We couldn't book that pickup");
        return;
      }
      orderId = booked.id;
      setPendingOrderId(orderId);
    }
    // Read it now: the card may have loaded a moment ago.
    const saved = useBooking.getState().card;
    const pay = saved
      ? await saveKnownCard(orderId, saved.id)
      : await presentSavePaymentMethod(orderId);
    if (!pay.ok) {
      let removed = false;
      try {
        removed = await cancelOrder(orderId);
      } catch {
        removed = false;
      }
      if (!removed) {
        setConfirmError({
          title: "This pickup is still in Upcoming",
          body: "Your card wasn't saved, and we couldn't remove the pickup. Try again.",
        });
        setSubmitting(false);
        AccessibilityInfo.announceForAccessibility("This pickup is still in Upcoming. Try again.");
        return;
      }
      setPendingOrderId(null);
      const canceled = /cancel/i.test(pay.message);
      const title = canceled ? "Card wasn't saved" : "Couldn't save your card";
      const body = canceled
        ? "You canceled card setup. This pickup isn't booked."
        : /isn't booked/i.test(pay.message) ? pay.message : `${pay.message} This pickup isn't booked.`;
      setConfirmError({ title, body });
      setSubmitting(false);
      AccessibilityInfo.announceForAccessibility(`${title}. ${body}`);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // It's theirs now. Left here, the next booking would take it for one they gave up on, and remove it.
    setPendingOrderId(null);
    setSubmitting(false);
    setStep("done");
    // The order carries the code now. The next booking starts without it.
    usePromo.getState().clear();
    void useImpact.getState().hydrate();
    // The new pickup is in Orders, and the offer they used is gone, before they look.
    void useActivity.getState().hydrate();
    void usePromo.getState().hydrateOffers();
  };

  const addToCalendar = async () => {
    if (!address || !chosenSlot) return;
    setCalendarNote(null);
    try {
      const perm = await Calendar.requestCalendarPermissions(true);
      if (perm.status !== "granted") {
        setCalendarNote("Calendar access is off.");
        return;
      }
      const calendar = Platform.OS === "ios"
        ? Calendar.getDefaultCalendarSync()
        : (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).find((item) => item.allowsModifications);
      if (!calendar) {
        setCalendarNote("No calendar is available on this device.");
        return;
      }
      const start = new Date(chosenSlot.startsAt);
      const end = new Date(chosenSlot.endsAt);
      await calendar.addEventWithForm({
        title: "Rapidual pickup",
        startDate: start,
        endDate: end,
        location: `${address.line1}, ${address.city}`,
        notes: "You're charged after WashHQ counts your bags.",
      });
    } catch {
      setCalendarNote("Couldn't add that pickup to your calendar.");
    }
  };

  const footer = (() => {
    if (step === "done") {
      return (
        <View>
          <Button title="Done" testID="book-done" accessibilityLabel="Done" onPress={onClose} />
          <Pressable
            onPress={() => void addToCalendar()}
            accessibilityRole="button"
            accessibilityLabel="Add to calendar"
            testID="book-calendar"
            className="items-center justify-center mt-2"
            style={{ minHeight: 44 }}
          >
            <Text className="text-primary font-semibold">Add to calendar</Text>
          </Pressable>
          {calendarNote ? <Text variant="footnote" className="text-danger text-center mt-1">{calendarNote}</Text> : null}
        </View>
      );
    }
    if (step === "address") {
      const chosen = addresses.find((a) => a.id === draftAddress);
      const blocked = !chosen || !canBookAddress(chosen) || !isSavedAddressId(chosen.id);
      const outside = Boolean(chosen && !addressInArea(chosen));
      if (!addresses.some((a) => canBookAddress(a) && isSavedAddressId(a.id)) && !outside) {
        return <Button title="Add an address" testID="wizard-add-address" onPress={() => router.push("/address/search")} />;
      }
      return (
        <View>
          <Button
            title="Use this address"
            testID="wizard-continue"
            accessibilityLabel="Use this address"
            disabled={blocked}
            onPress={() => {
              if (draftAddress) setAddress(draftAddress);
              setStep("review");
            }}
          />
          {outside && chosen ? (
            <Button
              title="Join the waitlist"
              variant="ghost"
              className="mt-2"
              testID="schedule-waitlist"
              accessibilityLabel="Join the waitlist"
              onPress={() => {
                useAddressDraft.getState().begin("book");
                useAddressDraft.getState().selectCandidate({
                  lat: chosen.lat,
                  lng: chosen.lng,
                  zip: chosen.zip,
                  line1: chosen.line1,
                  city: chosen.city,
                  state: chosen.state,
                  fullAddress: `${chosen.line1}, ${chosen.city}`,
                  mapboxId: chosen.mapboxId ?? null,
                });
                router.push("/address/waitlist");
              }}
            />
          ) : null}
        </View>
      );
    }
    if (step === "window") {
      // Nothing to pick, so there is no button to press. The message above it has one.
      if (load !== "ready" || !address || daysLoad === "error" || !days.some((day) => !day.full)) return null;
      const label = draftDate && draftWindow ? `Use ${dayLabel(draftDate)} · ${windowById(draftWindow)?.label ?? ""}` : "Use this window";
      return (
        <Button
          title={label}
          testID="wizard-continue"
          accessibilityLabel={label}
          priceOrEta
          disabled={!draftDate || !draftWindow || !matchingSlot(slots, draftDate, windowById(draftWindow)?.label ?? "")}
          onPress={() => {
            if (draftDate && draftWindow) setWhen(draftDate, draftWindow);
            setStep("review");
          }}
        />
      );
    }
    if (step === "bags") {
      const count = bagCount ?? 1;
      const totalCents = pickupPrice(count, promo).amountCents;
      const total = money(totalCents);
      return (
        <Button
          title={`Update · ${total} est.`}
          testID="wizard-continue"
          accessibilityLabel={`Update, estimated ${spokenMoney(totalCents)}`}
          priceOrEta
          onPress={() => {
            setBags(count);
            setStep("review");
          }}
        />
      );
    }
    if (confirmError) {
      return (
        <Button
          title="Try again"
          testID="book-retry"
          accessibilityLabel="Try again"
          loading={submitting}
          onPress={() => void confirm()}
        />
      );
    }
    // One button that always does something: it opens whatever is still missing.
    if (load === "ready" && !ready) {
      const next = !address
        ? { title: addresses.length > 0 ? "Choose your address" : "Add your address", go: () => (addresses.length > 0 ? setStep("address") : router.push("/address/search")) }
        : !dateOpen
          ? { title: "Choose a pickup window", go: () => setStep("window") }
          : { title: "Choose how many bags", go: () => { if (!bagCount) setBags(1); setStep("bags"); } };
      return <Button title={next.title} testID="wizard-next" onPress={next.go} />;
    }
    const totalCents = quoted?.amountCents ?? null;
    const total = totalCents != null ? money(totalCents) : null;
    const title = total ? `Confirm pickup · ${total} est.` : "Confirm pickup";
    return (
      <Button
        title={title}
        testID="wizard-confirm"
        accessibilityLabel={totalCents != null ? `Confirm pickup, estimated ${spokenMoney(totalCents)}` : "Confirm pickup"}
        accessibilityHint={address && window && dateISO && bagCount ? `Pickup ${longDayLabel(dateISO)}, ${window.label}, ${bagCount} bags, ${address.label}` : undefined}
        priceOrEta={price != null}
        disabled={!ready || load !== "ready" || checkingPromo}
        loading={submitting}
        onPress={() => void confirm()}
      />
    );
  })();


  if (unpaid?.blockBooking) {
    return (
      <BlockedBooking
        charge={unpaid}
        busy={fixing}
        onFix={() => {
          setFixing(true);
          void fixUnpaidCharge(unpaid.orderId).finally(() => {
            setFixing(false);
            void fetchUnpaidCharge().then(setUnpaid);
          });
        }}
      />
    );
  }

  return (
    <View className="flex-1 bg-surface">
      <View className="flex-row items-center px-5 pt-2 pb-2">
        {step === "review" || step === "done" ? (
          <View style={{ width: 44 }} />
        ) : (
          <Pressable
            onPress={() => setStep("review")}
            accessibilityRole="button"
            accessibilityLabel="Back"
            testID="book-back"
            className="items-center justify-center"
            style={{ width: 44, height: 44 }}
          >
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
        )}
        <View className="flex-1">
          {step !== "done" ? <Text variant="eyebrow">Laundry pickup</Text> : <Text variant="eyebrow">Laundry pickup</Text>}
          <Text variant="title2">
            {step === "address" ? "Pickup address" : step === "window" ? "Pickup window" : step === "bags" ? "How many bags?" : step === "done" ? "Pickup booked" : "Confirm your pickup"}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            if (step !== "done") {
              if (pendingOrderId) void useAbandoned.getState().drop(pendingOrderId);
              setPendingOrderId(null);
              useBooking.getState().dropUnsure();
            }
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel="Close"
          testID="book-close"
          className="rounded-full bg-surface-2 items-center justify-center"
          style={{ width: 44, height: 44 }}
        >
          <Ionicons name="close" size={22} color={colors.ink} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16 }}>
        {step === "done" && address && dateISO && window && bagCount ? (
          <Done
            line={`${dayLabel(dateISO)} · ${window.label} · ${bagCount} bag${bagCount === 1 ? "" : "s"}`}
            back={back}
            lateNote={lateNote}
            leaveBy={windowStartLabel(window.id)}
            total={money((quoted ?? priceView(bagCount)).amountCents)}
          />
        ) : null}
        {step === "done" ? <PushAsk title="Want to know when your driver is on the way?" style={{ marginTop: 16 }} /> : null}

        {step === "review" && showSkeleton ? <Skeleton /> : null}
        {step === "review" && load === "error" ? (
          <ErrorBanner title="We couldn't load your pickup" body="Check your connection and try again." />
        ) : null}
        {step === "review" && confirmError ? (
          <View testID="schedule-pay-error">
            <ErrorBanner title={confirmError.title} body={confirmError.body} />
          </View>
        ) : null}

        {step === "review" && load === "ready" ? (
          <View>
            <Row
              testID="book-row-address"
              icon="location"
              eyebrow="Pickup address"
              title={address ? `${address.label} · ${address.line1}` : "Choose"}
              sub={address ? `${address.city}, ${address.state} ${address.zip}` : "Add an address to book"}
              pill={address ? (canBookAddress(address) ? "In service area" : addressInArea(address) ? "Verify this address" : "Outside service area") : undefined}
              label={address ? `Pickup address, ${address.label}, ${address.line1}, ${address.city}. ${addressInArea(address) ? "In service area" : "Outside our service area"}. Button. Double tap to change.` : "Pickup address, choose. Button."}
              onPress={() => setStep("address")}
            />
            <Row
              testID="book-row-window"
              icon="calendar"
              eyebrow="When"
              title={dateISO && window ? `${dayLabel(dateISO)} · ${window.label}` : "Choose"}
              sub={back ?? "Choose a window"}
              eta={Boolean(dateISO && window)}
              label={dateISO && window ? `Pickup window, ${longDayLabel(dateISO)}, ${window.label}. ${back ?? ""}. Button.` : "Pickup window, choose. Button."}
              onPress={() => setStep("window")}
            />
            {lateNote ? <ReturnNote text={lateNote} testID="book-return-note" /> : null}
            <Row
              testID="book-row-bags"
              icon="bag-handle"
              eyebrow="Bags"
              title={bagCount ? `${bagCount} bag${bagCount === 1 ? "" : "s"}` : "Choose"}
              sub={bagsMatchLast ? "Same as your last pickup" : "Set how many bags to leave out"}
              label={bagCount ? `Bags, ${bagCount}. Button.` : "Bags, choose. Button."}
              onPress={() => {
                if (!bagCount) setBags(1);
                setStep("bags");
              }}
            />
            {price && quoted ? <PriceCard bags={price.bags} /> : null}
            {checkingPromo ? <Text variant="footnote" className="mt-3">Checking your promo code…</Text> : null}
            {promoError && !promo ? <Text variant="footnote" className="text-danger mt-3" accessibilityRole="alert" testID="book-promo-error">{promoError} No discount is applied.</Text> : null}
            <View className="flex-row items-start mt-4">
              <Ionicons name="lock-closed" size={16} color={colors.ink2} />
              <Text variant="footnote" className="flex-1 ml-2">
                You're charged after WashHQ counts your bags. The final amount is based on the count.
              </Text>
            </View>
            <Pressable
              onPress={() => {
                if (cardLoad === "error") {
                  void refreshCard();
                  return;
                }
                if (card) router.push("/payment-methods");
                else void presentAddCard().then(() => refresh());
              }}
              accessibilityRole="button"
              accessibilityLabel={cardLoad === "error" ? "Couldn't load your card. Try again." : card ? `Payment, ${card.brand} ending in ${card.last4}` : "Payment, add a card"}
              testID="book-payment"
              className="flex-row items-center mt-4 py-3 border-t border-line"
              style={{ minHeight: 62 }}
            >
              <View className="w-10 h-10 rounded-xl bg-surface-2 items-center justify-center">
                <Ionicons name="card" size={18} color={colors.primary} />
              </View>
              <View className="flex-1 ml-3">
                <Text variant="eyebrow">Payment</Text>
                <Text variant="headline">{cardLoad === "loading" ? "Loading your card" : cardLoad === "error" ? "Your card didn't load" : card ? `${card.brand} ·· ${card.last4}` : "Add a card"}</Text>
                {cardLoad === "error" ? <Text variant="footnote" className="text-primary">Tap to try again</Text> : null}
              </View>
              <Ionicons name={cardLoad === "error" ? "refresh" : "chevron-forward"} size={18} color={cardLoad === "error" ? colors.primary : colors.ink3} />
            </Pressable>
          </View>
        ) : null}

        {step === "address" ? (
          <View>
            {addresses.map((item) => {
              const selected = item.id === draftAddress;
              const outside = !canBookAddress(item);
              const unverified = addressInArea(item) && item.verifiedSource !== "mapbox_search";
              return (
                <Pressable
                  key={item.id}
                  disabled={outside}
                  onPress={() => setDraftAddress(item.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: outside }}
                  accessibilityLabel={`${item.label}, ${item.line1}, ${item.city} ${item.zip}. ${outside ? (unverified ? "Verify this address before pickup." : "Outside our service area. Not available for pickup.") : selected ? "Selected." : ""}`}
                  testID={`address-${item.id}`}
                  className={`mb-3 p-4 rounded-2xl border-2 ${selected ? "border-primary bg-primary-soft" : "border-line bg-surface"} ${outside ? "opacity-100" : ""}`}
                >
                  <View className="flex-row items-center">
                    <View className="w-10 h-10 rounded-xl bg-surface-2 items-center justify-center">
                      <Ionicons name="location" size={18} color={colors.primary} />
                    </View>
                    <View className="flex-1 ml-3">
                      <Text variant="headline">{item.label} · {item.line1}</Text>
                      <Text variant="footnote">{item.city}, {item.state} {item.zip}</Text>
                      <Text variant="eyebrow" className={outside ? "text-ink-2 mt-1" : "text-primary mt-1"}>
                        {unverified ? "Verify this address" : outside ? "Outside service area" : "In service area"}
                      </Text>
                    </View>
                    <View className={`w-6 h-6 rounded-full items-center justify-center ${selected ? "bg-primary" : "border border-line"}`}>
                      {selected ? <Ionicons name="checkmark" size={14} color={colors.onPrimary} /> : null}
                    </View>
                  </View>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => router.push("/address/search")}
              accessibilityRole="button"
              accessibilityLabel="Add a new address"
              testID="address-add"
              className="p-4 rounded-2xl border border-dashed border-line flex-row items-center"
              style={{ minHeight: 62 }}
            >
              <Ionicons name="add" size={20} color={colors.primary} />
              <Text className="text-primary font-semibold ml-2">Add a new address</Text>
            </Pressable>
            <Text variant="footnote" className="mt-3">
              We can't book pickups at addresses outside our pilot area yet.
            </Text>
          </View>
        ) : null}

        {step === "window" ? <WindowEditor
            dateISO={draftDate}
            windowId={draftWindow}
            onDate={(iso) => {
              setDraftDate(iso);
              // Another day can have other windows. Never keep one it doesn't have.
              const offered = PICKUP_WINDOWS.filter((w) => slots.some((slot) => slot.serviceDate === iso && slot.windowLabel === w.label));
              if (!offered.some((w) => w.id === draftWindow)) setDraftWindow(offered[0]?.id ?? null);
            }}
            onWindow={setDraftWindow}
            onAddress={() => (addresses.length > 0 ? setStep("address") : router.push("/address/search"))}
          /> : null}
        {step === "bags" ? <BagEditor /> : null}
        {load === "loading" && step === "review" && !showSkeleton ? (
          <Text variant="footnote" className="mt-2">Loading your saved details…</Text>
        ) : null}
      </ScrollView>

      {footer !== null || step === "review" ? <View className="px-5 pt-3 border-t border-line bg-surface" style={{ paddingBottom: barEnd }}>
        {step === "review" && load === "loading" ? (
          <Button title="Confirm pickup" disabled accessibilityLabel="Loading your pickup details" accessibilityState={{ busy: true, disabled: true }} testID="wizard-confirm" />
        ) : load === "error" && step === "review" && !confirmError ? (
          <Button title="Try again" testID="book-retry" accessibilityLabel="Try again" onPress={() => void refresh()} />
        ) : footer}
      </View> : null}
    </View>
  );
}

function Row({
  testID, icon, eyebrow, title, sub, pill, label, onPress, eta = false,
}: {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  eyebrow: string;
  title: string;
  sub: string;
  pill?: string;
  label: string;
  onPress: () => void;
  eta?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      className="flex-row items-center py-3 border-b border-line"
      style={{ minHeight: 62 }}
    >
      <View className="w-10 h-10 rounded-xl bg-surface-2 items-center justify-center">
        <Ionicons name={icon} size={18} color={colors.primary} />
      </View>
      <View className="flex-1 ml-3">
        <Text variant="eyebrow">{eyebrow}</Text>
        {eta ? <EtaText variant="headline">{title}</EtaText> : <Text variant="headline">{title}</Text>}
        <View className="flex-row items-center flex-wrap mt-0.5" style={{ columnGap: 8, rowGap: 4 }}>
          {eta ? <EtaText variant="footnote">{sub}</EtaText> : <Text variant="footnote">{sub}</Text>}
          {pill ? (
            <View className="px-2 rounded-xl bg-primary-soft" style={{ minHeight: 24, maxWidth: "100%", justifyContent: "center" }}>
              <Text variant="eyebrow" className="text-primary">{pill}</Text>
            </View>
          ) : null}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
    </Pressable>
  );
}

/** The server sends the return with every window, so any window of that day has it. */
function returnInfo(slots: readonly ReturnInfo[], dateISO: string): ReturnInfo {
  return slots.find((slot) => slot.serviceDate === dateISO) ?? { serviceDate: dateISO, returnDate: null, returnClosed: null };
}

/** Laundry that skips a weekend or a closed day. Said when the day is picked, at checkout, and once it's booked. */
function ReturnNote({ text, testID }: { text: string; testID: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} accessible accessibilityLabel={text} className="flex-row items-center mt-3 p-3 rounded-2xl bg-primary-soft">
      <Ionicons name="information-circle" size={18} color={colors.primary} />
      <Text variant="footnote" className="flex-1 ml-2 text-ink">{text}</Text>
    </View>
  );
}

function PriceCard({ bags }: { bags: number }) {
  const promo = usePromo((s) => s.promo);
  const price = priceView(bags);
  const quoted = pickupPrice(bags, promo);
  const hint = nextBagLine(bags);
  const { colors } = useTheme();
  const large = useLargeText();
  return (
    <View
      accessible
      accessibilityLabel={`Price. ${bags} ${bags === 1 ? "bag" : "bags"} at ${spokenMoney(price.tierCents)} each. Estimated total ${spokenMoney(quoted.amountCents)}.${hint ? ` ${hint}` : ""}`}
      className="mt-4 p-4 rounded-[20px] bg-bg border border-line"
    >
      <Text variant="eyebrow">Price per bag</Text>
      {large ? null : (
        // One bar split five ways, so it reads as a ladder: more bags, lower price.
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="price-ladder" className="flex-row mt-3 rounded-2xl bg-surface-2 p-1">
          {price.tiers.map((tier) => (
            <View key={tier.label} className={`flex-1 items-center rounded-xl py-2 ${tier.current ? "bg-primary" : ""}`}>
              <PriceText variant="subhead" style={{ color: tier.current ? colors.onPrimary : colors.ink, fontWeight: "700" }}>{money(tier.cents).replace(".00", "")}</PriceText>
              <Text variant="caption" maxFontSizeMultiplier={1.4} style={{ color: tier.current ? colors.onPrimary : colors.ink2 }}>{tier.label === "1" ? "1 bag" : tier.label}</Text>
            </View>
          ))}
        </View>
      )}
      <View className="flex-row flex-wrap items-baseline justify-between mt-4" style={{ gap: 4 }}>
        <Text variant="body">{bags} {bags === 1 ? "bag" : "bags"} × {money(price.tierCents)}</Text>
        <PriceText variant="headline">{money(price.amountCents)}</PriceText>
      </View>
      <View className="flex-row flex-wrap items-baseline justify-between mt-3 pt-3 border-t border-line" style={{ gap: 4 }}>
        <Text variant="headline">Estimated total</Text>
        <PriceText variant="title2">{money(quoted.amountCents)}</PriceText>
      </View>
      {quoted.promo ? (
        <Text variant="footnote" className="text-success mt-3">
          {quoted.promo.code} applied: {quoted.promo.label} (−{money(quoted.discountCents)})
        </Text>
      ) : null}
      {hint ? <PriceText variant="footnote" className="mt-3" style={{ color: colors.ink2 }}>{hint}</PriceText> : null}
    </View>
  );
}

function WindowEditor({
  dateISO, windowId, onDate, onWindow, onAddress,
}: {
  onAddress: () => void;
  dateISO: string | null;
  windowId: WindowId | null;
  onDate: (iso: string) => void;
  onWindow: (id: WindowId) => void;
}) {
  const { colors } = useTheme();
  const days = useBooking((s) => s.days);
  const slots = useBooking((s) => s.slots);
  const lateNote = dateISO ? returnNote(returnInfo(slots, dateISO)) : null;
  const closedDates = useBooking((s) => s.closedDates);
  const closed = closedDatesLine(closedDates, days[days.length - 1]?.isoDate ?? null);
  const firstOpen = days.find((day) => !day.full)?.isoDate ?? null;
  const windows = PICKUP_WINDOWS.filter((item) =>
    slots.some((slot) => slot.serviceDate === dateISO && slot.windowLabel === item.label),
  );
  const load = useBooking((s) => s.load);
  const daysLoad = useBooking((s) => s.daysLoad);
  const addressId = useBooking((s) => s.addressId);
  const refresh = useBooking((s) => s.refresh);
  if (load === "loading" || load === "idle") {
    return (
      <View testID="book-days-loading" accessibilityLabel="Loading pickup days" accessibilityState={{ busy: true }}>
        <View className="flex-row" style={{ gap: 8 }}>{[0, 1, 2, 3].map((i) => <View key={i} className="rounded-2xl bg-surface-2" style={{ width: 74, height: 78 }} />)}</View>
        {[0, 1, 2].map((i) => <View key={i} className="rounded-2xl bg-surface-2 mt-3" style={{ height: 60 }} />)}
      </View>
    );
  }
  if (load === "error" || daysLoad === "error") {
    return (
      <EmptyState
        testID="book-days-error"
        tone="problem"
        icon={<Ionicons name="cloud-offline-outline" size={32} color={colors.ink3} />}
        title="Pickup days didn't load"
        body="Check your connection and try again. Nothing is booked yet."
        action={{ label: "Try again", onPress: () => void refresh(), testID: "book-days-retry" }}
      />
    );
  }
  if (!addressId) {
    return (
      <EmptyState
        testID="book-days-no-address"
        icon={<Ionicons name="location-outline" size={32} color={colors.ink3} />}
        title="Where should we pick up?"
        body="Pickup days depend on your address."
        action={{ label: "Choose an address", onPress: onAddress, testID: "book-days-address" }}
      />
    );
  }
  if (!days.some((day) => !day.full)) {
    return (
      <View>
        <EmptyState
          testID="book-days-empty"
          icon={<Ionicons name="calendar-outline" size={32} color={colors.ink3} />}
          title={days.length > 0 ? "Every pickup day is full" : "No pickup days here yet"}
          body={days.length > 0 ? "New days open every week. You can also check again, since a spot can free up." : "This address isn't on a route right now."}
          action={{ label: "Check again", onPress: () => void refresh(), testID: "book-days-retry" }}
          secondary={{ label: "Use another address", onPress: onAddress }}
        />
        <SupportCall lead="Need a pickup sooner?" testID="book-days-call" />
      </View>
    );
  }
  return (
    <View>
      <Text variant="eyebrow" className="mb-2">Day</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {days.map((day) => {
          const selected = day.isoDate === dateISO;
          const date = dayLabel(day.isoDate);
          return (
            <Pressable
              key={day.isoDate}
              disabled={day.full}
              onPress={() => onDate(day.isoDate)}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: day.full }}
              accessibilityLabel={day.full ? `${longDayLabel(day.isoDate)}, full, unavailable` : `${longDayLabel(day.isoDate)}${selected ? ", selected" : ""}`}
              testID={day.isoDate === firstOpen ? "schedule-date-open" : `book-day-${day.isoDate}`}
              className={`items-center justify-center rounded-2xl ${selected ? "bg-primary" : "bg-surface-2"}`}
              style={{ minWidth: 74, minHeight: 78, paddingHorizontal: 10 }}
            >
              <Text variant="headline" className={selected ? "text-on-primary" : "text-ink"} style={day.full ? { textDecorationLine: "line-through" } : undefined}>{date.split(",")[0]}</Text>
              <Text className={selected ? "text-on-primary" : "text-ink-2"} variant="footnote">{shortDayLabel(day.isoDate)}</Text>
              {day.full ? <Text variant="caption" className={selected ? "text-on-primary" : "text-ink-3"}>Full</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {lateNote ? <ReturnNote text={lateNote} testID="book-window-return-note" /> : null}
      <Text variant="eyebrow" className="mt-5 mb-2">Window</Text>
      {windows.map((item, index) => {
        const selected = item.id === windowId;
        return (
          <Pressable
            key={item.id}
            onPress={() => onWindow(item.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`${item.label}${index === 0 ? ", earliest available" : ", open"}${selected ? ", selected" : ""}`}
            testID={`book-window-${item.id}`}
            className={`flex-row items-center px-4 mb-3 rounded-2xl border-2 ${selected ? "border-primary bg-primary-soft" : "border-line"}`}
            style={{ minHeight: 60 }}
          >
            <View className="flex-1">
              <EtaText variant="headline">{item.label}</EtaText>
              <Text variant="footnote">{index === 0 ? "Earliest available" : "Open"}</Text>
            </View>
            <View className={`w-6 h-6 rounded-full items-center justify-center ${selected ? "bg-primary" : "border border-line"}`}>
              {selected ? <Ionicons name="checkmark" size={14} color={colors.onPrimary} /> : null}
            </View>
          </Pressable>
        );
      })}
      <Text variant="footnote" testID="book-hours">Pickups run {SERVICE_HOURS}.{closed ? ` ${closed}` : ""}</Text>
    </View>
  );
}

function BagEditor() {
  const { colors } = useTheme();
  const bagCount = useBooking((s) => s.bagCount) ?? 1;
  const setBags = useBooking((s) => s.setBags);
  const change = (next: number) => {
    const count = Math.min(MAX_BAGS, Math.max(1, next));
    setBags(count);
    const total = money(priceView(count).amountCents);
    AccessibilityInfo.announceForAccessibility(`${count} bags. Estimated total ${total}.`);
  };
  return (
    <View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Number of bags"
        accessibilityValue={{ text: `${bagCount} bags` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "increment") change(bagCount + 1);
          if (event.nativeEvent.actionName === "decrement") change(bagCount - 1);
        }}
        testID="bag-stepper"
        className="flex-row items-center justify-center my-4"
      >
        <Pressable
          onPress={() => change(bagCount - 1)}
          accessibilityRole="button"
          accessibilityLabel="Fewer bags"
          testID="bag-decrement"
          className="w-14 h-14 rounded-full bg-surface-2 items-center justify-center"
        >
          <Ionicons name="remove" size={24} color={colors.ink} />
        </Pressable>
        <Text variant="metric" className="mx-8 text-center" style={{ minWidth: 64 }}>{bagCount}</Text>
        <Pressable
          onPress={() => change(bagCount + 1)}
          accessibilityRole="button"
          accessibilityLabel="More bags"
          testID="bag-increment"
          className="w-14 h-14 rounded-full bg-primary items-center justify-center"
        >
          <Ionicons name="add" size={24} color={colors.onPrimary} />
        </Pressable>
      </View>
      <Text variant="footnote" className="text-center mb-4">One bag is one load you set out.</Text>
      <PriceCard bags={bagCount} />
    </View>
  );
}

function Done({ line, back, lateNote, leaveBy, total }: { line: string; back: string | null; lateNote: string | null; leaveBy: string; total: string }) {
  const { colors } = useTheme();
  return (
    <View testID="schedule-success" className="items-center pt-6">
      <View className="w-24 h-24 rounded-full bg-primary items-center justify-center">
        <Ionicons name="checkmark" size={48} color={colors.onPrimary} />
      </View>
      <Text variant="title1" className="mt-6">You're booked</Text>
      <EtaText variant="body" className="mt-2 text-center">{line}</EtaText>
      {back ? <EtaText variant="headline" className="mt-1">{back}</EtaText> : null}
      {lateNote ? <ReturnNote text={lateNote} testID="booked-return-note" /> : null}
      <View className="w-full mt-6 p-4 rounded-2xl bg-surface-2 flex-row flex-wrap">
        <Ionicons name="bag-handle" size={18} color={colors.primary} />
        <EtaText variant="body" className="flex-1 ml-3">Leave your bags out by {leaveBy}.</EtaText>
      </View>
      <View className="w-full mt-3 p-4 rounded-2xl bg-surface-2 flex-row flex-wrap">
        <Ionicons name="card" size={18} color={colors.primary} />
        <View className="flex-1 ml-3">
          <PriceText variant="body">Estimated {total}.</PriceText>
          <Text variant="body">You're charged after WashHQ counts your bags.</Text>
        </View>
      </View>
    </View>
  );
}

function ErrorBanner({ title, body }: { title: string; body: string }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="alert" className="mb-4 p-4 rounded-2xl border border-danger flex-row" style={{ backgroundColor: colors.surface }}>
      <Ionicons name="warning" size={20} color={colors.danger} />
      <View className="flex-1 ml-3">
        <Text variant="headline" className="text-danger">{title}</Text>
        <Text variant="footnote" className="mt-1">{body}</Text>
      </View>
    </View>
  );
}

function Skeleton() {
  return (
    <View accessibilityLabel="Loading your pickup details" accessibilityState={{ busy: true }}>
      {[0, 1, 2].map((item) => (
        <View key={item} className="flex-row items-center py-3">
          <View className="w-10 h-10 rounded-xl bg-surface-2" />
          <View className="flex-1 ml-3">
            <View className="h-3 w-24 rounded bg-surface-2" />
            <View className="h-4 w-48 rounded bg-surface-2 mt-2" />
          </View>
        </View>
      ))}
      <View className="h-28 rounded-[20px] bg-surface-2 mt-4" />
    </View>
  );
}
