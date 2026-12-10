import { useEffect, useState } from "react";
import { View, Pressable, ScrollView, AccessibilityInfo, Platform } from "react-native";
import { BottomSheetScrollView } from "@gorhom/bottom-sheet";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Calendar from "expo-calendar";
import * as Haptics from "expo-haptics";
import { Button, Text } from "@rapidual/ui";
import { quoteLaundryCharge } from "@rapidual/utils";
import { useTheme } from "@rapidual/ui";
import { useBooking } from "@/store/booking";
import { OC_ROUTES } from "@/mock/routes";
import { createLaundryOrder, cancelOrder } from "@/data/repo";
import { presentAddCard, presentSavePaymentMethod, saveKnownCard } from "@/lib/payments";
import { isLive } from "@/lib/live";
import { createOrder } from "@/lib/orders";
import { DEFAULT_PREFERENCES } from "@/lib/defaults";
import { useImpact } from "@/store/impact";
import {
  addressInArea,
  dayA11y,
  dayLabel,
  MAX_BAGS,
  money,
  nextBagLine,
  PICKUP_WINDOWS,
  priceView,
  returnLabel,
  routeForAddress,
  scheduledISO,
  serviceDays,
  spokenMoney,
  upcomingDays,
  windowById,
  windowStartLabel,
  type WindowId,
} from "./model";

export function BookingFlow({ inSheet, onClose }: { inSheet?: boolean; onClose: () => void }) {
  const router = useRouter();
  const { colors } = useTheme();
  const load = useBooking((s) => s.load);
  const refresh = useBooking((s) => s.refresh);
  const step = useBooking((s) => s.step);
  const setStep = useBooking((s) => s.setStep);
  const addresses = useBooking((s) => s.addresses);
  const addressId = useBooking((s) => s.addressId);
  const dateISO = useBooking((s) => s.dateISO);
  const windowId = useBooking((s) => s.windowId);
  const bagCount = useBooking((s) => s.bagCount);
  const bagsMatchLast = useBooking((s) => s.bagsMatchLast);
  const card = useBooking((s) => s.card);
  const setAddress = useBooking((s) => s.setAddress);
  const setWhen = useBooking((s) => s.setWhen);
  const setBags = useBooking((s) => s.setBags);
  const pendingOrderId = useBooking((s) => s.pendingOrderId);
  const setPendingOrderId = useBooking((s) => s.setPendingOrderId);
  const [draftAddress, setDraftAddress] = useState<string | null>(addressId);
  const [draftDate, setDraftDate] = useState<string | null>(dateISO);
  const [draftWindow, setDraftWindow] = useState<WindowId | null>(windowId);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState(false);
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);

  useEffect(() => { void refresh(); }, [refresh]);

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
  const ready = Boolean(address && addressInArea(address) && dateISO && window && bagCount);
  const price = bagCount ? priceView(bagCount) : null;
  const back = dateISO ? returnLabel(dateISO) : null;

  const confirm = async () => {
    if (!address || !dateISO || !window || !bagCount || !addressInArea(address)) return;
    setSubmitting(true);
    setConfirmError(false);
    const quote = quoteLaundryCharge(bagCount, false, null);
    const when = scheduledISO(dateISO, window.startHour);
    const route = routeForAddress(address, OC_ROUTES);
    let orderId = pendingOrderId;
    if (!orderId) {
      const liveId = await createLaundryOrder({
        bagCount,
        perBag: quote.tierCents / 100,
        scheduledForISO: when,
        routeId: route?.id ?? null,
        addressId: address.id,
        preferences: { ...DEFAULT_PREFERENCES },
        rush: false,
        promoCode: null,
      });
      if (liveId) orderId = liveId;
      else if (await isLive()) {
        setConfirmError(true);
        setSubmitting(false);
        AccessibilityInfo.announceForAccessibility("We couldn't book that pickup");
        return;
      } else {
        const local = await createOrder({
          addressId: address.id,
          routeId: route?.id ?? "",
          scheduledFor: when,
          bagCount,
          preferences: DEFAULT_PREFERENCES,
        });
        orderId = local.id;
      }
      setPendingOrderId(orderId);
    }
    const pay = card
      ? await saveKnownCard(orderId, card.id)
      : await presentSavePaymentMethod(orderId);
    if (!pay.ok) {
      setConfirmError(true);
      setSubmitting(false);
      AccessibilityInfo.announceForAccessibility("We couldn't book that pickup");
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSubmitting(false);
    setStep("done");
    void useImpact.getState().hydrate();
  };

  const addToCalendar = async () => {
    if (!address || !dateISO || !window) return;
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
      const start = new Date(scheduledISO(dateISO, window.startHour));
      const end = new Date(scheduledISO(dateISO, window.endHour));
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
      const blocked = !chosen || !addressInArea(chosen);
      return (
        <Button
          title="Use this address"
          testID="book-address-use"
          accessibilityLabel="Use this address"
          disabled={blocked}
          onPress={() => {
            if (draftAddress) setAddress(draftAddress);
            setStep("review");
          }}
        />
      );
    }
    if (step === "window") {
      const label = draftDate && draftWindow ? `Use ${dayLabel(draftDate)} · ${windowById(draftWindow)?.label ?? ""}` : "Use this window";
      return (
        <Button
          title={label}
          testID="book-window-use"
          accessibilityLabel={label}
          labelMaxFontSizeMultiplier={2}
          disabled={!draftDate || !draftWindow}
          onPress={() => {
            if (draftDate && draftWindow) setWhen(draftDate, draftWindow);
            setStep("review");
          }}
        />
      );
    }
    if (step === "bags") {
      const count = bagCount ?? 1;
      const total = money(priceView(count).amountCents);
      return (
        <Button
          title={`Update · ${total} est.`}
          testID="book-bags-update"
          accessibilityLabel={`Update, estimated ${spokenMoney(priceView(count).amountCents)}`}
          labelMaxFontSizeMultiplier={2}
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
    const total = price ? money(price.amountCents) : null;
    const title = total ? `Confirm pickup · ${total} est.` : "Confirm pickup";
    return (
      <Button
        title={title}
        testID="book-confirm"
        accessibilityLabel={price ? `Confirm pickup, estimated ${spokenMoney(price.amountCents)}` : "Confirm pickup"}
        accessibilityHint={address && window && dateISO && bagCount ? `Pickup ${dayA11y(dateISO)}, ${window.label}, ${bagCount} bags, ${address.label}` : undefined}
        labelMaxFontSizeMultiplier={2}
        disabled={!ready || load !== "ready"}
        loading={submitting}
        onPress={() => void confirm()}
      />
    );
  })();

  const Scroll = inSheet ? BottomSheetScrollView : ScrollView;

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
            hitSlop={8}
            className="w-11 h-11 items-center justify-center"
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
            if (pendingOrderId && step !== "done") void cancelOrder(pendingOrderId);
            if (step !== "done") setPendingOrderId(null);
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel="Close"
          testID="book-close"
          hitSlop={8}
          className="w-11 h-11 rounded-full bg-surface-2 items-center justify-center"
        >
          <Ionicons name="close" size={22} color={colors.ink} />
        </Pressable>
      </View>

      <Scroll className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16 }}>
        {step === "done" && address && dateISO && window && bagCount ? (
          <Done
            line={`${dayLabel(dateISO)} · ${window.label} · ${bagCount} bag${bagCount === 1 ? "" : "s"}`}
            back={returnLabel(dateISO)}
            leaveBy={windowStartLabel(window.id)}
            total={money(priceView(bagCount).amountCents)}
          />
        ) : null}

        {step === "review" && showSkeleton ? <Skeleton /> : null}
        {step === "review" && load === "error" ? (
          <ErrorBanner title="We couldn't load your pickup" body="Check your connection and try again. You haven't been charged." />
        ) : null}
        {step === "review" && confirmError ? (
          <ErrorBanner title="We couldn't book that pickup" body="Check your connection and try again. You haven't been charged." />
        ) : null}

        {step === "review" && load === "ready" ? (
          <View>
            <Row
              testID="book-row-address"
              icon="location"
              eyebrow="Pickup address"
              title={address ? `${address.label} · ${address.line1}` : "Choose"}
              sub={address ? `${address.city}, ${address.state} ${address.zip}` : "Add an address to book"}
              pill={address ? (addressInArea(address) ? "In service area" : "Outside service area") : undefined}
              label={address ? `Pickup address, ${address.label}, ${address.line1}, ${address.city}. ${addressInArea(address) ? "In service area" : "Outside our service area"}. Button. Double tap to change.` : "Pickup address, choose. Button."}
              onPress={() => setStep("address")}
            />
            <Row
              testID="book-row-window"
              icon="calendar"
              eyebrow="When"
              title={dateISO && window ? `${dayLabel(dateISO)} · ${window.label}` : "Choose"}
              sub={back ?? "Choose a window"}
              label={dateISO && window ? `Pickup window, ${dayA11y(dateISO)}, ${window.label}. ${back ?? ""}. Button.` : "Pickup window, choose. Button."}
              onPress={() => setStep("window")}
            />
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
            {price ? <PriceCard bags={price.bags} /> : null}
            <View className="flex-row items-start mt-4">
              <Ionicons name="lock-closed" size={16} color={colors.ink2} />
              <Text variant="footnote" className="flex-1 ml-2">
                You're charged after WashHQ counts your bags. The final amount is based on the count.
              </Text>
            </View>
            <Pressable
              onPress={() => {
                if (card) router.push("/payment-methods");
                else void presentAddCard().then(() => refresh());
              }}
              accessibilityRole="button"
              accessibilityLabel={card ? `Payment, ${card.brand} ending in ${card.last4}` : "Payment, add a card"}
              testID="book-payment"
              className="flex-row items-center mt-4 py-3 border-t border-line"
              style={{ minHeight: 62 }}
            >
              <View className="w-10 h-10 rounded-xl bg-surface-2 items-center justify-center">
                <Ionicons name="card" size={18} color={colors.primary} />
              </View>
              <View className="flex-1 ml-3">
                <Text variant="eyebrow">Payment</Text>
                <Text variant="headline">{card ? `${card.brand} ·· ${card.last4}` : "Add a card"}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
            </Pressable>
          </View>
        ) : null}

        {step === "address" ? (
          <View>
            {addresses.map((item) => {
              const selected = item.id === draftAddress;
              const outside = !addressInArea(item);
              return (
                <Pressable
                  key={item.id}
                  disabled={outside}
                  onPress={() => setDraftAddress(item.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: outside }}
                  accessibilityLabel={`${item.label}, ${item.line1}, ${item.city} ${item.zip}. ${outside ? "Outside our service area. Not available for pickup." : selected ? "Selected." : ""}`}
                  testID={`book-address-${item.id}`}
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
                        {outside ? "Outside service area" : "In service area"}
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
              onPress={() => router.push("/addresses")}
              accessibilityRole="button"
              accessibilityLabel="Add a new address"
              testID="book-add-address"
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

        {step === "window" ? <WindowEditor dateISO={draftDate} windowId={draftWindow} addressId={addressId} onDate={setDraftDate} onWindow={setDraftWindow} /> : null}
        {step === "bags" ? <BagEditor /> : null}
        {load === "loading" && step === "review" && !showSkeleton ? (
          <Text variant="footnote" className="mt-2">Loading your saved details…</Text>
        ) : null}
      </Scroll>

      <View className="px-5 pt-3 border-t border-line bg-surface" style={{ paddingBottom: 16 }}>
        {step === "review" && load === "loading" ? (
          <Button title="Confirm pickup" disabled accessibilityLabel="Loading your pickup details" accessibilityState={{ busy: true, disabled: true }} testID="book-confirm" />
        ) : load === "error" && step === "review" && !confirmError ? (
          <Button title="Try again" testID="book-retry" accessibilityLabel="Try again" onPress={() => void refresh()} />
        ) : footer}
      </View>
    </View>
  );
}

function Row({
  testID, icon, eyebrow, title, sub, pill, label, onPress,
}: {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  eyebrow: string;
  title: string;
  sub: string;
  pill?: string;
  label: string;
  onPress: () => void;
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
        <Text variant="headline">{title}</Text>
        <View className="flex-row items-center flex-wrap mt-0.5">
          <Text variant="footnote">{sub}</Text>
          {pill ? (
            <View className="ml-2 px-2 rounded-full bg-primary-soft" style={{ minHeight: 24, justifyContent: "center" }}>
              <Text variant="eyebrow" className="text-primary">{pill}</Text>
            </View>
          ) : null}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
    </Pressable>
  );
}

function PriceCard({ bags }: { bags: number }) {
  const price = priceView(bags);
  const hint = nextBagLine(bags);
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`Price. ${bags} bags at ${spokenMoney(price.tierCents)} each. Estimated total ${spokenMoney(price.amountCents)}.${hint ? ` ${hint}` : ""}`}
      className="mt-4 p-4 rounded-[20px] bg-bg border border-line"
    >
      <Text variant="eyebrow">Price</Text>
      <View accessibilityElementsHidden className="flex-row mt-3 gap-1">
        {price.tiers.map((tier) => (
          <View key={tier.label} className="flex-1 items-center">
            <Text variant="caption" className={tier.current ? "text-primary" : "text-ink-3"} maxFontSizeMultiplier={2}>{money(tier.cents)}</Text>
            <View className={`h-8 w-full mt-1 rounded-md ${tier.current ? "bg-primary" : "bg-surface-2"}`} />
            <Text variant="caption" className={tier.current ? "text-on-primary" : "text-ink-3"}>{tier.label}</Text>
          </View>
        ))}
      </View>
      <View className="flex-row items-center justify-between mt-4">
        <Text variant="body">{bags} bags × {money(price.tierCents)}</Text>
        <Text variant="headline" maxFontSizeMultiplier={2}>{money(price.amountCents)}</Text>
      </View>
      <View className="flex-row items-center justify-between mt-3 pt-3 border-t border-line">
        <Text variant="headline">Estimated total</Text>
        <Text variant="title2" maxFontSizeMultiplier={2}>{money(price.amountCents)}</Text>
      </View>
      {hint ? <Text variant="footnote" className="mt-3" style={{ color: colors.ink2 }}>{hint}</Text> : null}
    </View>
  );
}

function WindowEditor({
  dateISO, windowId, addressId, onDate, onWindow,
}: {
  dateISO: string | null;
  windowId: WindowId | null;
  addressId: string | null;
  onDate: (iso: string) => void;
  onWindow: (id: WindowId) => void;
}) {
  const { colors } = useTheme();
  const addresses = useBooking((s) => s.addresses);
  const address = addresses.find((a) => a.id === addressId) ?? null;
  const route = address ? routeForAddress(address, OC_ROUTES) : null;
  const days = route ? serviceDays(route.serviceDay, null) : upcomingDays();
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
              accessibilityLabel={day.full ? `${dayA11y(day.isoDate)}, full, unavailable` : `${dayA11y(day.isoDate)}${selected ? ", selected" : ""}`}
              testID={`book-day-${day.isoDate}`}
              className={`items-center justify-center rounded-2xl ${selected ? "bg-primary" : "bg-surface-2"}`}
              style={{ width: 74, minHeight: 78, opacity: day.full ? 1 : 1 }}
            >
              <Text className={selected ? "text-on-primary font-semibold" : "text-ink font-semibold"} style={day.full ? { textDecorationLine: "line-through" } : undefined}>{date.split(",")[0]}</Text>
              <Text className={selected ? "text-on-primary" : "text-ink-2"} variant="footnote">{date.split(" ").slice(-1)[0]}</Text>
              {day.full ? <Text variant="caption" className={selected ? "text-on-primary" : "text-ink-3"}>Full</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <Text variant="eyebrow" className="mt-5 mb-2">Window</Text>
      {PICKUP_WINDOWS.map((item, index) => {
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
              <Text variant="headline">{item.label}</Text>
              <Text variant="footnote">{index === 0 ? "Earliest available" : "Open"}</Text>
            </View>
            <View className={`w-6 h-6 rounded-full items-center justify-center ${selected ? "bg-primary" : "border border-line"}`}>
              {selected ? <Ionicons name="checkmark" size={14} color={colors.onPrimary} /> : null}
            </View>
          </Pressable>
        );
      })}
      <Text variant="footnote">Windows come from your route. A day is marked full only when the route reports no room left.</Text>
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

function Done({ line, back, leaveBy, total }: { line: string; back: string; leaveBy: string; total: string }) {
  const { colors } = useTheme();
  return (
    <View className="items-center pt-6">
      <View className="w-24 h-24 rounded-full bg-primary items-center justify-center">
        <Ionicons name="checkmark" size={48} color={colors.onPrimary} />
      </View>
      <Text variant="title1" className="mt-6">You're booked</Text>
      <Text variant="body" className="mt-2 text-center" maxFontSizeMultiplier={2}>{line}</Text>
      <Text variant="headline" className="mt-1" maxFontSizeMultiplier={2}>{back}</Text>
      <View className="w-full mt-6 p-4 rounded-2xl bg-surface-2 flex-row">
        <Ionicons name="bag-handle" size={18} color={colors.primary} />
        <Text variant="body" className="flex-1 ml-3">Leave your bags out by {leaveBy}.</Text>
      </View>
      <View className="w-full mt-3 p-4 rounded-2xl bg-surface-2 flex-row">
        <Ionicons name="card" size={18} color={colors.primary} />
        <Text variant="body" className="flex-1 ml-3">Estimated {total}. You're charged after WashHQ counts your bags.</Text>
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
