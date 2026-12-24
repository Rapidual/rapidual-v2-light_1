import { useEffect, useState } from "react";
import { View, Pressable, ScrollView, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { Text, Card, space } from "@rapidual/ui";
import { currency, predictPickup, bagTierPrice } from "@rapidual/utils";
import { FEATURES } from "@/lib/features";
import { colors } from "@/theme/tokens";
import { useSession } from "@/store/session";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { useLoyalty } from "@/store/loyalty";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useActivity } from "@/store/activity";
import { fetchPickupHistory } from "@/data/repo";
import { fetchAddresses } from "@/lib/addresses";
import { toHomeAddress, type HomeAddressView } from "@/lib/homeAddress";
import { scheduleRouteParams } from "@/lib/scheduleParams";
import { pickupPrice } from "@/lib/promo";
import { usePromo } from "@/store/promo";
import { QuickOrderCard, OrderNowBar } from "@/components/order/QuickOrderCard";
import { SavingsCard } from "@/components/SavingsPanel";
import { PromoCodeEntry } from "@/components/PromoCodeEntry";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, suggestionStats, type Suggestion, type SuggestionAction } from "@/lib/suggestions";
import { RetailLinkCard, RetailMark, retailTileLabel } from "@/components/retail/RetailLinkCard";
import { SectionHeader } from "@/components/home/SectionHeader";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";
import { ChargeAttention } from "@/components/PaymentNeeded";
import { useChargeAttention } from "@/hooks/useChargeAttention";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { CountedChargeCard } from "@/components/CountedChargeCard";
import { useSeenCharges } from "@/store/seenCharges";
import { HomeMap } from "@/components/home/HomeMap";

/** Service categories — the DoorDash-style icon row. */
const SERVICES: { label: string; icon: keyof typeof Ionicons.glyphMap; href: Href; tint: string }[] = [
  { label: "Laundry", icon: "shirt", href: "/schedule", tint: "#FF6B2C" },
  { label: "Marketplace", icon: "storefront", href: "/marketplace", tint: "#0E9F6E" },
  { label: "Standing Pickup", icon: "repeat", href: "/recurring", tint: "#2563EB" },
  { label: "Rewards", icon: "gift", href: "/rewards", tint: "#DB2777" },
];

const DAYL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const GUTTER = space[5];
const SECTION = space[6];
const TAB_BAR = space[14] + space[8];
const ORDER_BAR = space[2] + space[3] + space[10] + space[3] + space[3];
const CHIP = space[14] + space[8];

function liveSuggestions(items: Suggestion[], historyLive: boolean, activityLive: boolean): Suggestion[] {
  return items.map((item) => {
    if (item.match == null) return item;
    const fromHistory = item.id === "bags" || item.id === "day" || item.id === "recurring";
    if (fromHistory ? historyLive : activityLive) return item;
    const next = { ...item };
    delete next.match;
    return next;
  });
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function Home() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const firstName = ((user?.user_metadata?.full_name as string | undefined) ?? "").split(" ")[0] || "there";

  const unread = useNotifications((s) => s.items.filter((n) => !n.read).length);
  const points = useLoyalty((s) => s.points);
  const recurringActive = useRecurring((s) => s.active);
  const recurringDay = useRecurring((s) => s.weekday);
  const activity = useActivity((s) => s.items);
  const activityLive = useActivity((s) => s.live);
  const inFlight = activity.find((a) => a.status === "in_progress");
  const lastLaundry = activity.find((a) => a.kind === "laundry" && a.status === "completed");

  const [history, setHistory] = useState<{ weekday: number; bags: number }[]>([]);
  const [historyLive, setHistoryLive] = useState(false);
  useEffect(() => {
    void fetchPickupHistory().then((h) => {
      if (!h) return;
      setHistory(h);
      setHistoryLive(true);
    });
  }, []);
  const pred = predictPickup(history);

  // Bag count picked right on Home (the original web app's flow). Order Now
  // carries it into the schedule flow, which skips straight to address.
  const [bags, setBags] = useState(1);
  // Promo entered under Real Order Price rides along into the schedule flow.
  const promo = usePromo((s) => s.promo);
  const promoChecking = usePromo((s) => s.checking);
  const promoError = usePromo((s) => s.error);
  const applyPromo = usePromo((s) => s.apply);
  const clearPromo = usePromo((s) => s.clear);
  const offers = usePromo((s) => s.offers);
  const charge = pickupPrice(bags, promo);
  const suggestions = buildSuggestions({ history, items: activity, recurringActive, offers });
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags") setBags(a.bags);
    else if (a.kind === "promo") void applyPromo(a.code);
    else if (a.kind === "schedule") router.push({ pathname: "/schedule", params: scheduleRouteParams(a.bags, null) });
    else if (a.kind === "store") void openRetailerSite(a.retailerId);
    else router.push("/recurring");
  };
  const orderNow = () =>
    router.push({ pathname: "/schedule", params: scheduleRouteParams(bags, charge.promo?.code ?? null) });

  const [homeAddress, setHomeAddress] = useState<HomeAddressView>({ status: "loading" });
  const loadAddress = () => {
    setHomeAddress({ status: "loading" });
    void fetchAddresses().then((rows) => setHomeAddress(toHomeAddress(rows)));
  };
  useEffect(() => {
    let live = true;
    void fetchAddresses().then((rows) => {
      if (live) setHomeAddress(toHomeAddress(rows));
    });
    return () => { live = false; };
  }, []);
  const attention = useChargeAttention();
  const counted = useCountedCharge(undefined, inFlight?.kind === "laundry" ? inFlight.id : undefined);
  const seenCharges = useSeenCharges((s) => s.ids);
  const markSeen = useSeenCharges((s) => s.markSeen);
  const newCharge = counted && !seenCharges.includes(counted.orderId) ? counted : null;
  const attentionVisible = attention.load !== "ready" || Boolean(attention.charge || attention.toast || attention.notice);
  const addressLabel = homeAddress.status === "ready"
    ? homeAddress.label
    : homeAddress.status === "empty"
      ? "Add address"
      : null;
  const addressA11y = homeAddress.status === "loading"
    ? "Loading pickup address"
    : homeAddress.status === "error"
      ? "Couldn't load your address"
      : homeAddress.status === "empty"
        ? "Add address"
        : `Pickup at ${homeAddress.label}`;
  const onAddressPress = () => {
    if (homeAddress.status === "loading") return;
    if (homeAddress.status === "error") {
      loadAddress();
      return;
    }
    if (homeAddress.status === "empty") {
      router.push("/address/search");
      return;
    }
    orderNow();
  };

  const pilotPartners = RETAIL_PARTNERS.filter((p) => p.available);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const promoWidth = screenWidth - GUTTER * 2 - space[8];
  const suggestionsForHome = liveSuggestions(suggestions, historyLive, activityLive);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: ORDER_BAR + TAB_BAR + insets.bottom }}
      >
        {/* ── Deliver-to pill + bell (the Uber Eats header) ── */}
        <View className="flex-row items-center justify-between" style={{ paddingHorizontal: GUTTER, paddingTop: space[2], paddingBottom: space[3] }}>
          <Pressable
            onPress={onAddressPress}
            accessibilityRole="button"
            accessibilityLabel={addressA11y}
            testID="home-address"
            className="flex-row items-center active:opacity-70"
          >
            <Text variant="caption" style={{ marginRight: space[1] }}>Pickup at</Text>
            {addressLabel ? <Text variant="headline">{addressLabel}</Text> : null}
            <Ionicons name="chevron-down" size={16} color={colors.ink} style={{ marginLeft: space[1] }} />
          </Pressable>
          <Pressable
            onPress={() => router.push("/notifications")}
            accessibilityRole="button"
            accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
            className="rounded-full bg-navy-600 items-center justify-center"
            style={{ width: space[10], height: space[10] }}
            hitSlop={space[2]}
          >
            <Ionicons name="notifications-outline" size={20} color={colors.ink} />
            {unread > 0 ? (
              <View className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-orange-500 items-center justify-center">
                <Text variant="caption" style={{ color: "#FFFFFF" }}>{unread}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {/* ── Search bar ── */}
        <Pressable
          onPress={() => router.push("/marketplace")}
          accessibilityRole="button"
          accessibilityLabel="Search Target, Home Depot, laundry"
          className="flex-row items-center rounded-full bg-navy-600 active:opacity-80"
          style={{ marginHorizontal: GUTTER, marginBottom: space[4], paddingHorizontal: space[4], paddingVertical: space[3] }}
        >
          <Ionicons name="search" size={18} color={colors.inkMuted} />
          <Text variant="body" style={{ marginLeft: space[2] }}>Search Target, Home Depot, laundry…</Text>
        </Pressable>

        {/* ── Service chips ── */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: GUTTER, gap: space[5] }}>
          {SERVICES.map((s) => (
            <Pressable key={s.label} onPress={() => router.push(s.href)} accessibilityRole="button" accessibilityLabel={s.label} className="items-center active:opacity-70" style={{ width: CHIP }}>
              <View className="rounded-full items-center justify-center" style={{ width: space[14], height: space[14], backgroundColor: `${s.tint}14` }}>
                <Ionicons name={s.icon} size={24} color={s.tint} />
              </View>
              <Text variant="caption" numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: space[2], textAlign: "center" }}>{s.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* ── Greeting ── */}
        <View style={{ paddingHorizontal: GUTTER, marginTop: SECTION }}>
          <Text variant="title">{greeting()}, {firstName}</Text>
        </View>

        {attentionVisible ? (
          <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
            <ChargeAttention
              load={attention.load}
              charge={attention.charge}
              busy={attention.busy}
              message={attention.message}
              toast={attention.toast}
              notice={attention.notice}
              onVerify={() => void attention.onVerify()}
              onUpdateCard={() => void attention.onUpdateCard()}
              onRetry={() => void attention.refresh()}
            />
          </View>
        ) : null}

        {newCharge ? (
          <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
            <CountedChargeCard
              charge={newCharge}
              onReceipt={() => {
                markSeen(newCharge.orderId);
                router.push(`/receipt/${newCharge.orderId}`);
              }}
              onDismiss={() => markSeen(newCharge.orderId)}
            />
          </View>
        ) : null}

        <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <QuickOrderCard
            bags={bags}
            onBagsChange={setBags}
            suggestedBags={pred?.typicalBags ?? null}
            onOrder={orderNow}
          />
        </View>

        <Pressable
          onPress={orderNow}
          accessibilityRole="button"
          accessibilityLabel="Map, book a pickup"
          testID="home-map"
          className="active:opacity-90"
          style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
        >
          <View className="rounded-2xl bg-navy-700 border border-navy-500 overflow-hidden">
            <HomeMap />
          </View>
        </Pressable>

        {/* ── Environmental & cost savings (from the original web app) ── */}
        <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <SavingsCard
            bagCount={bags}
            orderTotal={charge.amountCents / 100}
            footer={
              <PromoCodeEntry
                applied={charge.promo}
                discountCents={charge.discountCents}
                checking={promoChecking}
                error={promoError}
                onApply={applyPromo}
                onClear={clearPromo}
              />
            }
          />
        </View>

        {/* ── Link retail accounts (from the original web app) ── */}
        <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <RetailLinkCard
            onSeeAll={() => router.push("/link-accounts")}
            onOpenStore={(id) => void openRetailerSite(id)}
            onOpenMarketplace={() => router.push("/marketplace")}
          />
        </View>

        {/* ── In-flight order banner ── */}
        {inFlight ? (
          <Pressable
            onPress={() => router.push(inFlight.kind === "laundry" ? `/track?id=${inFlight.id}` : "/activity")}
            accessibilityRole="button"
            accessibilityLabel={`${inFlight.title} is on the way`}
            className="active:opacity-90"
            style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
          >
            <Card className="flex-row items-center border-orange-500/40">
              <View className="rounded-full bg-orange-500 items-center justify-center" style={{ width: space[10] + space[1], height: space[10] + space[1] }}>
                <Ionicons name={inFlight.kind === "laundry" ? "shirt" : "cube"} size={20} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1, marginLeft: space[3] }}>
                <Text variant="headline">{inFlight.title} is on the way</Text>
                <Text variant="caption" style={{ marginTop: space[1] }}>{inFlight.subtitle} · {inFlight.date}</Text>
              </View>
              <View className="flex-row items-center">
                <Text variant="label" style={{ color: colors.primary, marginRight: space[1] }}>Track</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.orange400} />
              </View>
            </Card>
          </Pressable>
        ) : null}

        {/* ── Predicted pickup (smart banner) ── */}
        <Pressable
          onPress={() => router.push("/schedule")}
          accessibilityRole="button"
          accessibilityLabel="Schedule a pickup"
          className="active:opacity-90"
          style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
        >
          <Card>
            <View className="flex-row items-center">
              <View className="rounded-2xl bg-navy-600 items-center justify-center" style={{ width: space[10] + space[1], height: space[10] + space[1] }}>
                <Ionicons name="calendar" size={20} color={colors.orange400} />
              </View>
              <View style={{ flex: 1, marginLeft: space[3] }}>
                <Text variant="headline">
                  {recurringActive ? `Standing pickup ${DAYL[recurringDay] ?? ""}` : pred ? `You usually order ${DAYL[pred.weekday] ?? ""}s` : "Schedule a pickup"}
                </Text>
                <Text variant="caption" style={{ marginTop: space[1] }}>
                  {recurringActive ? "Your usual day · tap to book this week" : pred ? `${pred.typicalBags} bags predicted · one tap to schedule` : "Pay only for the bags that go out"}
                </Text>
              </View>
              <View className="rounded-full bg-orange-500" style={{ paddingHorizontal: space[4], paddingVertical: space[2] }}>
                <Text variant="label" style={{ color: "#FFFFFF" }}>Schedule</Text>
              </View>
            </View>
          </Card>
        </Pressable>

        <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <PersonalSuggestions
            suggestions={suggestionsForHome}
            stats={suggestionStats(activity)}
            onAction={onSuggestion}
            showStats={activityLive}
          />
        </View>

        {/* ── Promo rail ── */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: GUTTER, gap: space[3], marginTop: SECTION }}
        >
          <Pressable onPress={() => router.push("/schedule")} accessibilityRole="button" accessibilityLabel="$7 a bag. No subscription." className="active:opacity-90">
            <View className="rounded-2xl bg-orange-500" style={{ width: promoWidth, padding: space[4] }}>
              <Text variant="title2" style={{ color: "#FFFFFF" }}>$7 a bag.</Text>
              <Text variant="title2" style={{ color: "#FFFFFF" }}>No subscription.</Text>
              <Text variant="caption" style={{ color: "rgba(255,255,255,0.8)", marginTop: space[2] }}>Falls to {currency(bagTierPrice(5))}/bag at 5+. Charged after we count the bags that go out.</Text>
            </View>
          </Pressable>
          {FEATURES.referrals ? (
            <Pressable onPress={() => router.push("/refer")} accessibilityRole="button" accessibilityLabel="Give $7, get $7" className="active:opacity-90">
              <View className="rounded-2xl" style={{ width: promoWidth, padding: space[4], backgroundColor: "#17181C" }}>
                <Text variant="title2" style={{ color: "#FFFFFF" }}>Give $7, get $7</Text>
                <Text variant="caption" style={{ color: "rgba(255,255,255,0.7)", marginTop: space[2] }}>One free bag for you and every friend who tries Rapidual</Text>
              </View>
            </Pressable>
          ) : null}
          <Pressable onPress={() => router.push("/marketplace")} accessibilityRole="button" accessibilityLabel="Same-day, from stores near you" className="active:opacity-90">
            <View className="rounded-2xl" style={{ width: promoWidth, padding: space[4], backgroundColor: "#0E9F6E" }}>
              <Text variant="title2" style={{ color: "#FFFFFF" }}>Same-day, from stores near you</Text>
              <Text variant="caption" style={{ color: "rgba(255,255,255,0.8)", marginTop: space[2] }}>Your order rides the laundry route — 5 to 10 miles, not 50</Text>
            </View>
          </Pressable>
        </ScrollView>

        {/* ── Order again ── */}
        {lastLaundry ? (
          <View style={{ paddingHorizontal: GUTTER, marginTop: SECTION }}>
            <SectionHeader title="Order again" />
            <Pressable onPress={() => router.push("/schedule")} accessibilityRole="button" accessibilityLabel="Order again" className="active:opacity-90">
              <Card className="flex-row items-center">
                <View className="rounded-2xl bg-navy-600 items-center justify-center" style={{ width: space[10] + space[1], height: space[10] + space[1] }}>
                  <Ionicons name="refresh" size={20} color={colors.ink} />
                </View>
                <View style={{ flex: 1, marginLeft: space[3] }}>
                  <Text variant="headline">{lastLaundry.subtitle.split(" · ")[0]} · Laundry</Text>
                  <Text variant="caption" style={{ marginTop: space[1] }}>{lastLaundry.amount === null ? lastLaundry.date : `Last order ${currency(lastLaundry.amount)} · ${lastLaundry.date}`}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
              </Card>
            </Pressable>
          </View>
        ) : null}

        {/* ── Partner stores ── */}
        <View style={{ paddingHorizontal: GUTTER, marginTop: SECTION }}>
          <SectionHeader
            title="Stores on your route"
            trailing={
              <Pressable onPress={() => router.push("/marketplace")} hitSlop={space[2]} accessibilityRole="button" accessibilityLabel="See all stores">
                <Text variant="label" style={{ color: colors.primary }}>See all</Text>
              </Pressable>
            }
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: GUTTER, gap: space[3] }}>
          {pilotPartners.map((p) => (
            <Pressable key={p.id} onPress={() => void openRetailerSite(p.id)} accessibilityRole="button" accessibilityLabel={retailTileLabel(p)} accessibilityHint={retailerSiteHint(p.id)} className="active:opacity-90">
              <View className="rounded-2xl bg-navy-700 border border-navy-500" style={{ width: space[14] + space[14] + space[10], padding: space[3] }}>
                <View className="rounded-full items-center justify-center overflow-hidden" style={{ width: space[8] + space[4], height: space[8] + space[4], backgroundColor: "#FFFFFF" }}>
                  <RetailMark partner={p} small />
                </View>
                <Text variant="headline" numberOfLines={1} style={{ marginTop: space[2] }}>{retailTileLabel(p)}</Text>
                <Text variant="caption" style={{ marginTop: space[1] }}>{p.category}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>

        {/* ── Points strip: the ledger balance, or nothing ── */}
        {points === null ? null : <Pressable
          onPress={() => router.push("/rewards")}
          accessibilityRole="button"
          accessibilityLabel={`${points.toLocaleString()} Rapid Points`}
          className="active:opacity-90"
          style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
        >
          <View className="flex-row items-center rounded-2xl bg-navy-600" style={{ paddingHorizontal: space[4], paddingVertical: space[3] }}>
            <Ionicons name="star" size={18} color={colors.orange400} />
            <Text variant="headline" style={{ marginLeft: space[2], flex: 1 }}>{points.toLocaleString()} Rapid Points</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
          </View>
        </Pressable>}
      </ScrollView>
      <OrderNowBar bags={bags} onOrder={orderNow} total={charge.amountCents / 100} />
    </SafeAreaView>
  );
}
