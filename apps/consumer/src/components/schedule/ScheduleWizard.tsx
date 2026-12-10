import { useEffect, useMemo, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, Card, Button, Input, Badge } from "@rapidual/ui";
import { currency, shortDate, timeOfDay, pickupQuote, quoteLaundryCharge } from "@rapidual/utils";
import { matchRoutes, slotStatus } from "@rapidual/logistics-engine";
import type { Address, LaundryPreferences, Order } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { OC_ROUTES } from "@/mock/routes";
import { MOCK_ADDRESSES } from "@/mock/addresses";
import { useUserLocation } from "@/hooks/useUserLocation";
import { createOrder } from "@/lib/orders";
import { DEFAULT_PREFERENCES } from "@/lib/defaults";
import { presentSavePaymentMethod, fixUnpaidCharge } from "@/lib/payments";
import { createLaundryOrder, committedBagsFor, cancelOrder, fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { BlockedBooking } from "@/components/PaymentNeeded";
import { fetchAddresses, persistAddress } from "@/lib/addresses";
import { isLive } from "@/lib/live";
import { SavingsPanel } from "@/components/SavingsPanel";
import { useRecurring } from "@/store/recurring";
import { useLoyalty } from "@/store/loyalty";
import { DETERGENTS, FOLDS, TEMPS, labelOf } from "@/lib/preferences";
import { Chip } from "./Chip";
import { nextServiceDates } from "./dates";

const STEPS = ["Address", "Date", "Bags", "Preferences", "Review"] as const;

export function ScheduleWizard() {
  const router = useRouter();
  const { coords } = useUserLocation();
  const [step, setStep] = useState(0);
  const [addresses, setAddresses] = useState<Address[]>(MOCK_ADDRESSES);
  const [addressId, setAddressId] = useState<string | null>(MOCK_ADDRESSES[0]?.id ?? null);
  const [adding, setAdding] = useState(false);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ label: "Home", line1: "", city: "", zip: "" });

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [bagCount, setBagCount] = useState(1);
  const [prefs, setPrefs] = useState<LaundryPreferences>(DEFAULT_PREFERENCES);

  const [addons, setAddons] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [created, setCreated] = useState<Order | null>(null);
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const setRecurringActive = useRecurring((s) => s.setActive);
  const setRecurringWeekday = useRecurring((s) => s.setWeekday);
  const setRecurringBags = useRecurring((s) => s.setBags);
  const [promoCode, setPromoCode] = useState("");
  const [promoKind, setPromoKind] = useState<"pct15" | "cred5" | null>(null);
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [promoNote, setPromoNote] = useState<string | null>(null);
  const earnPoints = useLoyalty((s) => s.earn);

  const selectedAddress = addresses.find((a) => a.id === addressId) ?? null;

  useEffect(() => {
    let on = true;
    (async () => {
      const rows = await fetchAddresses();
      if (!on || rows === null) return;
      setAddresses(rows);
      setAddressId((current) => (rows.some((a) => a.id === current) ? current : rows[0]?.id ?? null));
    })();
    return () => { on = false; };
  }, []);

  const route = useMemo(() => {
    if (!selectedAddress) return null;
    return (
      OC_ROUTES.find((r) => r.id === selectedAddress.routeId) ??
      matchRoutes(selectedAddress, OC_ROUTES, 100)[0]?.route ??
      null
    );
  }, [selectedAddress]);

  const dates = useMemo(() => (route ? nextServiceDates(route.serviceDay) : []), [route]);
  const committedFor = (iso: string) => {
    let h = 0;
    for (let i = 0; i < iso.length; i++) h = (h * 31 + iso.charCodeAt(i)) >>> 0;
    return h % 66;
  };
  // Real committed bags per slot when the backend is live; hash fallback otherwise.
  const [committed, setCommitted] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!route) return;
    let on = true;
    (async () => {
      const out: Record<string, number> = {};
      for (const d of dates) {
        const iso = d.toISOString();
        const n = await committedBagsFor(route.id, iso);
        if (n !== null) out[iso] = n;
      }
      if (on && Object.keys(out).length) setCommitted(out);
    })();
    return () => { on = false; };
  }, [route, dates]);

  // Reset the chosen date whenever the route (and thus the service day) changes.
  useEffect(() => {
    setSelectedDate(null);
  }, [route?.id]);

  let firstOpenIso: string | null = null;
  for (const day of dates) {
    const iso = day.toISOString();
    if (!slotStatus(committed[iso] ?? committedFor(iso)).full) {
      firstOpenIso = iso;
      break;
    }
  }

  const quote = pickupQuote(bagCount);
  // Same cents formula the server charges after the bag count. This number is an estimate.
  const charge = quoteLaundryCharge(bagCount, appliedPromoCode);
  const discount = charge.discountCents / 100;
  const estimated = charge.amountCents / 100;
  const pointsToEarn = Math.round(estimated * 10);

  const applyPromo = () => {
    const c = promoCode.trim().toUpperCase();
    if (c === "WELCOME15" || c === "RAPID15") { setPromoKind("pct15"); setAppliedPromoCode(c); setPromoNote("15% off applied"); }
    else if (c === "FREEDEL") { setPromoKind("cred5"); setAppliedPromoCode("FREEDEL"); setPromoNote("$5 credit applied"); }
    else { setPromoKind(null); setAppliedPromoCode(null); setPromoNote(c ? "Invalid code" : null); }
  };

  const canContinue =
    (step === 0 && !!addressId && !adding) ||
    (step === 1 && !!selectedDate) ||
    step === 2 ||
    step === 3;

  const saveNewAddress = async () => {
    if (!draft.line1 || !draft.city || !draft.zip) return;
    setAddressError(null);
    const matched = matchRoutes(coords, OC_ROUTES, 100)[0]?.route;
    const addr: Address = {
      id: `addr_${Math.random().toString(36).slice(2, 7)}`,
      label: draft.label || "Home",
      line1: draft.line1,
      city: draft.city,
      state: "CA",
      zip: draft.zip,
      lat: coords.lat,
      lng: coords.lng,
      routeId: matched?.id,
    };
    const live = await isLive();
    const savedId = await persistAddress(addr);
    if (live && !savedId) {
      setAddressError("Couldn't save that address. Check the street, city, and ZIP, then try again.");
      return;
    }
    const stored = savedId ? { ...addr, id: savedId } : addr;
    setAddresses((prev) => [...prev, stored]);
    setAddressId(stored.id);
    setAdding(false);
    setDraft({ label: "Home", line1: "", city: "", zip: "" });
  };

  const confirm = async () => {
    if (!route || !selectedDate) return;
    const held = await fetchUnpaidCharge();
    if (held?.blockBooking) {
      setUnpaid(held);
      setPayError("Payment needed before another pickup can be scheduled.");
      return;
    }
    setSubmitting(true);
    setPayError(null);
    // Save the pickup first, then a card. The bag charge happens after WashHQ
    // counts what actually went out — nothing is captured here.
    let idForOrder = addressId;
    if (selectedAddress && (await isLive())) {
      const savedId = await persistAddress(selectedAddress);
      if (!savedId) {
        setPayError("Save a pickup address before scheduling.");
        setSubmitting(false);
        return;
      }
      idForOrder = savedId;
      if (savedId !== selectedAddress.id) {
        setAddresses((prev) => prev.map((a) => (a.id === selectedAddress.id ? { ...a, id: savedId } : a)));
        setAddressId(savedId);
      }
    }
    const booked = await createLaundryOrder({
      bagCount,
      perBag: quote.effectivePerBag,
      scheduledForISO: selectedDate,
      routeId: route.id,
      addressId: idForOrder,
      preferences: { ...(prefs as unknown as Record<string, unknown>), addons },
      promoCode: charge.promoCode,
    });
    if (!booked.id) {
      setPayError(booked.message ?? "Couldn't schedule that pickup. Check the address and try again.");
      setSubmitting(false);
      return;
    }
    const liveOrderId = booked.id;
    const pay = await presentSavePaymentMethod(liveOrderId);
    if (!pay.ok) {
      if (liveOrderId) void cancelOrder(liveOrderId);
      setPayError(pay.message);
      setSubmitting(false);
      return;
    }
    const now = new Date().toISOString();
    const order = liveOrderId
      ? {
          id: liveOrderId,
          userId: "local",
          addressId: idForOrder ?? "",
          routeId: route.id,
          stage: "scheduled" as const,
          bagCount,
          perBagPrice: quote.effectivePerBag,
          scheduledFor: selectedDate,
          preferences: prefs,
          photos: [],
          createdAt: now,
          updatedAt: now,
        }
        : await createOrder({
          addressId: idForOrder!,
          routeId: route.id,
          scheduledFor: selectedDate,
          bagCount,
          preferences: prefs,
        });
    earnPoints(pointsToEarn);
    if (repeatWeekly) {
      setRecurringWeekday(new Date(selectedDate).getDay());
      setRecurringBags(bagCount);
      setRecurringActive(true);
    }
    setSubmitting(false);
    setCreated(order);
    setStep(5);
  };

  const reset = () => {
    setCreated(null);
    setStep(0);
    setBagCount(1);
    setSelectedDate(null);
  };

  const [unpaid, setUnpaid] = useState<UnpaidCharge | null>(null);
  const [fixing, setFixing] = useState(false);
  useEffect(() => {
    let on = true;
    void fetchUnpaidCharge().then((row) => { if (on) setUnpaid(row); });
    return () => { on = false; };
  }, []);

  if (unpaid?.blockBooking) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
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
      </SafeAreaView>
    );
  }

  // ── Success ──────────────────────────────────────────────
  if (step === 5 && created) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
        <View className="flex-1 px-5 justify-center items-center">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark" size={42} color={colors.success} />
          </View>
          <Text variant="title" testID="schedule-success" className="mt-6 text-center">
            Pickup scheduled
          </Text>
          <Text variant="label" className="mt-2 text-center leading-6">
            {shortDate(created.scheduledFor)} · {selectedAddress?.label} · {created.bagCount} bag
            {created.bagCount > 1 ? "s" : ""}
          </Text>
          <Text variant="caption" className="mt-3 text-center leading-5 px-4">
            Nothing is billed today. We charge the per-bag ladder only for the bags WashHQ counts.
          </Text>
        </View>
        <View className="px-5 pb-4">
          <Button title="Track this order" onPress={() => router.push("/track")} />
          <Button title="View bag tags" variant="secondary" className="mt-2" onPress={() => router.push(`/bag-tags/${created.id}?bags=${created.bagCount}`)} />
          <Button title="Schedule another" variant="ghost" className="mt-1" onPress={reset} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      {/* Header + progress */}
      <View className="px-5 pt-2 pb-4">
        <View className="flex-row items-center justify-between">
          {step > 0 ? (
            <Pressable testID="booking-back" onPress={() => setStep((s) => s - 1)} hitSlop={12}>
              <Ionicons name="chevron-back" size={26} color={colors.ink} />
            </Pressable>
          ) : (
            <View style={{ width: 26 }} />
          )}
          <Text variant="label">
            Step {step + 1} of {STEPS.length}
          </Text>
          <View style={{ width: 26 }} />
        </View>
        <Text variant="title" className="mt-2">
          {STEPS[step]}
        </Text>
        <View className="h-1.5 rounded-full bg-navy-700 mt-3 overflow-hidden">
          <View
            className="h-full bg-orange-500 rounded-full"
            style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
          />
        </View>
      </View>

      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-6" showsVerticalScrollIndicator={false}>
        {/* ── Step 0: Address ── */}
        {step === 0 && !adding && (
          <View className="gap-3">
            {addresses.map((a) => {
              const selected = a.id === addressId;
              const aRoute = OC_ROUTES.find((r) => r.id === a.routeId);
              return (
                <Pressable key={a.id} testID={`address-${a.id}`} onPress={() => setAddressId(a.id)}>
                  <Card elevated={selected} className={selected ? "border-orange-500" : ""}>
                    <View className="flex-row items-center">
                      <Ionicons
                        name={selected ? "radio-button-on" : "radio-button-off"}
                        size={22}
                        color={selected ? colors.orange : colors.inkFaint}
                      />
                      <View className="flex-1 ml-3">
                        <Text variant="heading" className="text-base">
                          {a.label}
                        </Text>
                        <Text variant="caption" className="mt-0.5">
                          {a.line1}, {a.city} {a.zip}
                        </Text>
                      </View>
                      {aRoute ? <Badge label={aRoute.city} tone="navy" /> : null}
                    </View>
                  </Card>
                </Pressable>
              );
            })}
            <Pressable
              testID="address-add"
              onPress={() => setAdding(true)}
              className="rounded-2xl border border-dashed border-navy-500 p-4 flex-row items-center justify-center active:opacity-80"
            >
              <Ionicons name="add" size={20} color={colors.orange} />
              <Text className="text-orange-500 font-semibold ml-2">Add an address</Text>
            </Pressable>
          </View>
        )}

        {step === 0 && adding && (
          <View>
            <View className="flex-row gap-2 mb-4">
              {["Home", "Office", "Other"].map((l) => (
                <Chip key={l} label={l} selected={draft.label === l} onPress={() => setDraft((d) => ({ ...d, label: l }))} />
              ))}
            </View>
            <Input testID="address-street" label="Street address" value={draft.line1} onChangeText={(t) => setDraft((d) => ({ ...d, line1: t }))} placeholder="123 Main St" />
            <Input testID="address-city" label="City" value={draft.city} onChangeText={(t) => setDraft((d) => ({ ...d, city: t }))} placeholder="Santa Ana" />
            <Input testID="address-zip" label="ZIP" value={draft.zip} onChangeText={(t) => setDraft((d) => ({ ...d, zip: t }))} placeholder="92705" keyboardType="number-pad" />
            <Text variant="caption" className="mb-4">
              We'll match this address to the nearest Rapidual route automatically.
            </Text>
            {addressError ? <Text testID="address-error" className="text-danger text-sm mb-3">{addressError}</Text> : null}
            <Button title="Save address" testID="address-save" onPress={() => void saveNewAddress()} />
            <Button title="Cancel" variant="ghost" className="mt-1" onPress={() => setAdding(false)} />
          </View>
        )}

        {/* ── Step 1: Date ── */}
        {step === 1 && (
          <View>
            {addressId && !route ? (
              <Card className="mb-4 flex-row items-center" style={{ borderColor: colors.orange }}>
                <Ionicons name="alert-circle" size={20} color={colors.orange} />
                <Text variant="label" className="ml-3 flex-1">We're not on your street yet — join the waitlist and we'll route to you soon.</Text>
              </Card>
            ) : null}
            {route ? (
              <Card className="mb-4 flex-row items-center">
                <Ionicons name="map" size={20} color={colors.orange} />
                <Text variant="label" className="ml-3 flex-1">
                  {route.name} runs on {dates.length ? shortDate(dates[0]!.toISOString()).split(",")[0] : ""}s
                </Text>
              </Card>
            ) : null}
            <View className="gap-3">
              {dates.map((d) => {
                const iso = d.toISOString();
                const selected = iso === selectedDate;
                const slot = slotStatus(committed[iso] ?? committedFor(iso));
                return (
                  <Pressable
                    key={iso}
                    testID={iso === firstOpenIso ? "schedule-date-open" : `booking-date-${dates.indexOf(d)}`}
                    accessibilityRole="button"
                    accessibilityLabel={shortDate(iso)}
                    disabled={slot.full}
                    onPress={() => setSelectedDate(iso)}
                    style={{ opacity: slot.full ? 0.5 : 1 }}
                  >
                    <Card elevated={selected} className={selected ? "border-orange-500" : ""}>
                      <View className="flex-row items-center">
                        <Ionicons
                          name={selected ? "radio-button-on" : "radio-button-off"}
                          size={22}
                          color={selected ? colors.orange : colors.inkFaint}
                        />
                        <View className="ml-3 flex-1">
                          <Text variant="heading" className="text-base">{shortDate(iso)}</Text>
                          <Text variant="caption" className="mt-0.5">Pickup window from {timeOfDay(iso)}</Text>
                        </View>
                        {slot.full ? (
                          <View className="rounded-full bg-navy-600 border border-navy-500 px-3 py-1"><Text className="text-ink-faint text-xs font-semibold">Full</Text></View>
                        ) : (
                          <Text variant="caption" className={slot.almostFull ? "text-orange-400" : "text-ink-muted"}>{slot.remaining} slots left</Text>
                        )}
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* ── Step 2: Bags ── */}
        {step === 2 && (
          <View>
            <Card elevated className="items-center py-8">
              <Text variant="label">Bags this pickup</Text>
              <View className="flex-row items-center mt-4">
                <Pressable
                  testID="booking-bags-less"
                  accessibilityRole="button"
                  accessibilityLabel="Remove a bag"
                  onPress={() => setBagCount((b) => Math.max(1, b - 1))}
                  className="w-12 h-12 rounded-full bg-navy-600 border border-navy-500 items-center justify-center active:opacity-80"
                >
                  <Ionicons name="remove" size={24} color={colors.ink} />
                </Pressable>
                <Text variant="display" className="mx-8 w-12 text-center">
                  {bagCount}
                </Text>
                <Pressable
                  testID="booking-bags-more"
                  accessibilityRole="button"
                  accessibilityLabel="Add a bag"
                  onPress={() => setBagCount((b) => b + 1)}
                  className="w-12 h-12 rounded-full bg-orange-500 items-center justify-center active:opacity-80"
                >
                  <Ionicons name="add" size={24} color="#FFFFFF" />
                </Pressable>
              </View>
            </Card>
            <Card className="mt-3">
              <View className="flex-row items-end justify-between">
                <View>
                  <Text variant="caption">PER BAG · APPLIES TO EVERY BAG</Text>
                  <Text variant="title" className="text-orange-400">{currency(quote.effectivePerBag)}</Text>
                </View>
                <View className="items-end">
                  <Text variant="caption">TOTAL</Text>
                  <Text variant="title">{currency(quote.total)}</Text>
                </View>
              </View>
              {quote.savingsVsFlat > 0 ? (
                <View className="self-start rounded-full bg-success/15 px-3 py-1 mt-3">
                  <Text className="text-success text-xs font-semibold">
                    Saving {currency(quote.savingsVsFlat)} vs $7/bag
                  </Text>
                </View>
              ) : null}
              <Pressable
                onPress={() => setBagCount((b) => b + 1)}
                className="flex-row items-center justify-between mt-3 pt-3 border-t border-navy-600/60 active:opacity-80"
              >
                <Text variant="label">Add bag {quote.bags + 1}</Text>
                <View className="flex-row items-center">
                  <Text variant="body" className="text-orange-400 font-semibold">only {currency(quote.nextBagPrice)}</Text>
                  <Ionicons name="add-circle" size={20} color={colors.orange} className="ml-2" />
                </View>
              </Pressable>
            </Card>

            <Card className="mt-3">
              <Text variant="caption" className="tracking-wider mb-2">THE LADDER — MORE BAGS, LOWER PRICE</Text>
              <View className="flex-row gap-2">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = n === Math.min(quote.bags, 5);
                  const tier = 7 - 0.5 * (n - 1);
                  return (
                    <View key={n} className={`flex-1 items-center rounded-xl py-2 ${active ? "bg-orange-500" : "bg-navy-600"}`}>
                      <Text className={`text-[11px] font-semibold ${active ? "text-white/80" : "text-ink-faint"}`}>{n === 5 ? "5+" : n}</Text>
                      <Text className={`text-sm font-bold ${active ? "text-white" : "text-ink"}`}>${tier.toFixed(2).replace(".00", "")}</Text>
                    </View>
                  );
                })}
              </View>
              <Text variant="caption" className="text-ink-faint mt-3">
                A standard bag holds ~12 lb — about 1.5 machine loads. 3 bags = $18, 5 bags = $25.
              </Text>
            </Card>

            <Card className="mt-3">
              <Text variant="caption" className="tracking-wider mb-2">ADD TO THIS PICKUP</Text>
              <View className="flex-row gap-2">
                {[
                  { id: "shoe_repair", label: "Shoe repair", icon: "footsteps" as const },
                  { id: "tailoring", label: "Tailoring", icon: "cut" as const },
                ].map((svc) => {
                  const on = addons.includes(svc.id);
                  return (
                    <Pressable
                      key={svc.id}
                      onPress={() => setAddons((a) => (on ? a.filter((x) => x !== svc.id) : [...a, svc.id]))}
                      className={`flex-1 items-center rounded-xl py-3 border ${on ? "bg-orange-500/10 border-orange-500" : "bg-navy-600 border-navy-500"} active:opacity-80`}
                    >
                      <Ionicons name={svc.icon} size={18} color={on ? colors.orange400 : colors.inkMuted} />
                      <Text variant="caption" className={`mt-1 font-medium ${on ? "text-orange-400" : "text-ink-muted"}`}>{svc.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text variant="caption" className="text-ink-faint mt-3">
                Rides the same pickup — priced per item after inspection at WashHQ.
              </Text>
            </Card>
          </View>
        )}

        {/* ── Step 3: Preferences ── */}
        {step === 3 && (
          <View className="gap-5">
            <View>
              <Text variant="label" className="mb-2">Detergent</Text>
              <View className="flex-row flex-wrap gap-2">
                {DETERGENTS.map((o) => (
                  <Chip key={o.v} label={o.label} selected={prefs.detergent === o.v} onPress={() => setPrefs((p) => ({ ...p, detergent: o.v }))} />
                ))}
              </View>
            </View>
            <View>
              <Text variant="label" className="mb-2">Fold style</Text>
              <View className="flex-row flex-wrap gap-2">
                {FOLDS.map((o) => (
                  <Chip key={o.v} label={o.label} selected={prefs.fold === o.v} onPress={() => setPrefs((p) => ({ ...p, fold: o.v }))} />
                ))}
              </View>
            </View>
            <View>
              <Text variant="label" className="mb-2">Water temperature</Text>
              <View className="flex-row flex-wrap gap-2">
                {TEMPS.map((o) => (
                  <Chip key={o.v} label={o.label} selected={prefs.waterTemp === o.v} onPress={() => setPrefs((p) => ({ ...p, waterTemp: o.v }))} />
                ))}
              </View>
            </View>
            <Card className="gap-3">
              <Pressable className="flex-row items-center justify-between" onPress={() => setPrefs((p) => ({ ...p, separateDelicates: !p.separateDelicates }))}>
                <Text variant="body">Separate delicates</Text>
                <Ionicons name={prefs.separateDelicates ? "toggle" : "toggle-outline"} size={32} color={prefs.separateDelicates ? colors.orange : colors.inkFaint} />
              </Pressable>
              <Pressable className="flex-row items-center justify-between" onPress={() => setPrefs((p) => ({ ...p, starchShirts: !p.starchShirts }))}>
                <Text variant="body">Starch shirts</Text>
                <Ionicons name={prefs.starchShirts ? "toggle" : "toggle-outline"} size={32} color={prefs.starchShirts ? colors.orange : colors.inkFaint} />
              </Pressable>
            </Card>
            <Input label="Notes for your driver" value={prefs.notes ?? ""} onChangeText={(t) => setPrefs((p) => ({ ...p, notes: t }))} placeholder="Leave bins by the side gate…" multiline />
          </View>
        )}

        {/* ── Step 4: Review ── */}
        {step === 4 && (
          <View testID="booking-review" className="gap-3">
            <Card>
              <Row icon="location" label="Address" value={`${selectedAddress?.label} · ${selectedAddress?.line1}`} />
              <Divider />
              <Row icon="map" label="Route" value={route?.name ?? "—"} />
              <Divider />
              <Row icon="calendar" label="Pickup" value={selectedDate ? shortDate(selectedDate) : "—"} />
              <Divider />
              <Row icon="bag-handle" label="Bags" value={String(bagCount)} />
              <Divider />
              <Row icon="water" label="Wash" value={`${labelOf(DETERGENTS, prefs.detergent)} · ${labelOf(TEMPS, prefs.waterTemp)} · ${labelOf(FOLDS, prefs.fold)}`} />
            </Card>
            <Pressable testID="booking-review-repeat" onPress={() => setRepeatWeekly((v) => !v)}>
              <Card className="flex-row items-center">
                <View className="w-10 h-10 rounded-full bg-orange-500/15 items-center justify-center"><Ionicons name="repeat" size={18} color={colors.orange} /></View>
                <View className="flex-1 ml-3">
                  <Text variant="heading" className="text-base">Repeat this weekly</Text>
                  <Text variant="caption" className="mt-0.5">Same day, same bags — pay per bag, cancel anytime</Text>
                </View>
                <Ionicons name={repeatWeekly ? "toggle" : "toggle-outline"} size={38} color={repeatWeekly ? colors.orange : colors.inkFaint} />
              </Card>
            </Pressable>

            <SavingsPanel
              promoCode={promoCode}
              setPromoCode={setPromoCode}
              applyPromo={applyPromo}
              promoNote={promoNote}
              promoActive={!!promoKind}
              discount={discount}
              dueNow={estimated}
              pointsToEarn={pointsToEarn}
            />
          </View>
        )}
      </ScrollView>

      {/* Footer */}
      {step < 5 && !(step === 0 && adding) ? (
        <View className="px-5 pb-4 pt-3 bg-navy-800 border-t border-navy-500">
          {payError ? <Text testID="schedule-pay-error" className="text-danger text-sm mb-2 text-center">{payError}</Text> : null}
          {step >= 2 ? (
            <View className="flex-row items-center justify-between mb-2">
              <Text testID="booking-review-estimate" variant="caption" className="text-ink-muted">
                {quote.bags} bag{quote.bags === 1 ? "" : "s"} · {currency(quote.effectivePerBag)}/bag · charged after count
              </Text>
              <Text variant="body" className="font-bold">Est. {currency(estimated)}</Text>
            </View>
          ) : null}
          {step < 4 ? (
            <Button title="Continue" testID="wizard-continue" accessibilityLabel="Continue" disabled={!canContinue} onPress={() => setStep((s) => s + 1)} />
          ) : (
            <Button title="Schedule pickup" testID="wizard-confirm" accessibilityLabel="Schedule pickup" loading={submitting} onPress={confirm} />
          )}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Divider() {
  return <View className="h-px bg-navy-600/60 my-3" />;
}

function Row({ icon, label, value }: { icon: keyof typeof import("@expo/vector-icons").Ionicons.glyphMap; label: string; value: string }) {
  return (
    <View className="flex-row items-center">
      <Ionicons name={icon} size={18} color={colors.inkMuted} />
      <Text variant="label" className="ml-3 w-20">{label}</Text>
      <Text variant="body" className="flex-1 text-right">{value}</Text>
    </View>
  );
}
