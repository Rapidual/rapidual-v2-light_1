import { useCallback, useEffect, useState } from "react";
import { View, Pressable, ScrollView, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter, type Href } from "expo-router";
import { Text, Card, space, useLargeText, usePull, useTheme } from "@rapidual/ui";
import { currency, predictPickup, bagTierPrice } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import { useSession } from "@/store/session";
import { refreshBigStores, useBigStores } from "@/data/bigStores";
import { useLoyalty } from "@/store/loyalty";
import { useTryAgain } from "@/store/online";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useActivity } from "@/store/activity";
import { fetchPickupHistory } from "@/data/repo";
import { fetchAddresses } from "@/lib/addresses";
import { rememberHome, useLastHome } from "@/lib/lastHome";
import { useBooking } from "@/store/booking";
import { toHomeAddress, type HomeAddressView } from "@/lib/homeAddress";
import { scheduleRouteParams } from "@/lib/scheduleParams";
import { pickupPrice } from "@/lib/promo";
import { reorderBags } from "@/lib/reorder";
import { usePromo } from "@/store/promo";
import { QuickOrderCard, OrderNowBar } from "@/components/order/QuickOrderCard";
import { SavingsCard } from "@/components/SavingsPanel";
import { PromoCodeEntry } from "@/components/PromoCodeEntry";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, type SuggestionAction } from "@/lib/suggestions";
import { RetailLinkCard, RetailMark, retailTileLabel } from "@/components/retail/RetailLinkCard";
import { SectionHeader } from "@/components/home/SectionHeader";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";
import { ChargeAttention } from "@/components/PaymentNeeded";
import { useChargeAttention } from "@/hooks/useChargeAttention";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { CountedChargeCard } from "@/components/CountedChargeCard";
import { useSeenCharges } from "@/store/seenCharges";
import { ActiveHero, NowHero } from "@/components/onDemand/NowHero";
import { ImpactLine } from "@/components/home/ImpactLine";
import { LocalStores } from "@/components/home/LocalStores";
import { useHomeNow } from "@/hooks/useHomeNow";
import { ShopOnHome } from "@/shop/ShopOnHome";
import { HomeMap } from "@/components/home/HomeMap";

/** Service categories — the DoorDash-style icon row. */
const SERVICES: { label: string; icon: keyof typeof Ionicons.glyphMap; href: Href; tint: string; night?: string }[] = [
  { label: "Laundry", icon: "shirt", href: "/schedule", tint: "#FF6B2C" },
  { label: "Shop", icon: "storefront", href: "/marketplace", tint: "#0E9F6E" },
  { label: "Usual day", icon: "repeat", href: "/recurring", tint: "#2563EB", night: "#60A5FA" },
  { label: "Rewards", icon: "gift", href: "/rewards", tint: "#DB2777", night: "#F472B6" },
];

const DAYL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const GUTTER = space[5];
const SECTION = space[6];
const CHIP = space[14] + space[8];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** "$7", not "$7.00". Always from the price ladder. */
const dollars = (n: number) => currency(n).replace(".00", "");

export default function Home() {
  const colors = useColors();
  const { scheme } = useTheme();
  const large = useLargeText();
  // The deeper blue and pink disappear against a dark background.
  const tintOf = (s: { tint: string; night?: string }) => (scheme === "dark" ? s.night ?? s.tint : s.tint);
  const router = useRouter();
  const user = useSession((s) => s.user);
  const firstName = ((user?.user_metadata?.full_name as string | undefined) ?? "").split(" ")[0] || "there";

  const unread = useNotifications((s) => s.items.filter((n) => !n.read).length);
  const points = useLoyalty((s) => s.points);
  const recurringActive = useRecurring((s) => s.active);
  const recurringDay = useRecurring((s) => s.weekday);
  const activity = useActivity((s) => s.items);
  const inFlight = activity.find((a) => a.status === "in_progress");
  const lastLaundry = activity.find((a) => a.kind === "laundry" && a.status === "completed");

  const [history, setHistory] = useState<{ weekday: number; bags: number }[]>([]);
  useEffect(() => {
    void fetchPickupHistory().then((h) => {
      if (h) setHistory(h);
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
  const big = useBigStores();
  const charge = pickupPrice(bags, promo);
  const suggestions = buildSuggestions({ history, items: activity, recurringActive, offers, stores: big.map((b) => b.id) });
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags") setBags(a.bags);
    else if (a.kind === "promo") void applyPromo(a.code);
    else if (a.kind === "schedule") router.push({ pathname: "/schedule", params: scheduleRouteParams(a.bags, null) });
    else if (a.kind === "store") void openRetailerSite(a.retailerId);
    else router.push("/recurring");
  };
  const orderNow = () =>
    router.push({ pathname: "/schedule", params: scheduleRouteParams(bags, charge.promo?.code ?? null) });

  const last = useLastHome((s) => (s.userId !== null && s.userId === user?.id ? s.home : null));
  const [loadedAddress, setLoaded] = useState<HomeAddressView>({ status: "loading" });
  // Last time's, until this time's is here.
  const homeAddress: HomeAddressView = loadedAddress.status === "loading" && last ? last : loadedAddress;
  const setHomeAddress = useCallback((view: HomeAddressView) => { setLoaded(view); rememberHome(user?.id ?? null, view); }, [user?.id]);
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
  }, [setHomeAddress]);
  // Booking is the next thing most people open. Once Home has settled, load it.
  useEffect(() => { const soon = setTimeout(() => useBooking.getState().warm(), 1500); return () => clearTimeout(soon); }, []);
  // A driver now is the main way to order, so it's first wherever one can really come. It shows nothing while it's off.
  const now = useHomeNow(true, homeAddress.status === "ready" ? homeAddress.id : null);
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
      : homeAddress.status === "error" ? "Tap to try again" : null;
  // Home fills itself in once the server answers. Nobody should have to pull it down.
  useTryAgain(homeAddress.status === "error", () => { loadAddress(); void useActivity.getState().hydrate(); });
  const addressA11y = homeAddress.status === "loading"
    ? "Loading pickup address"
    : homeAddress.status === "error"
      ? "Couldn't load your address. Try again"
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

  const pull = usePull(async () => {
    await Promise.all([useActivity.getState().hydrate(), useNotifications.getState().hydrate(), usePromo.getState().hydrateOffers(), refreshBigStores(), fetchAddresses().then((rows) => { if (rows) setHomeAddress(toHomeAddress(rows)); })]);
  });
  const { width: screenWidth } = useWindowDimensions();
  const promoWidth = screenWidth - GUTTER * 2 - space[8];

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        refreshControl={pull}
        contentContainerStyle={{ paddingBottom: space[8] }}
      >
        {/* ── Deliver-to pill + bell (the Uber Eats header) ── */}
        <View className="flex-row items-center justify-between" style={{ paddingHorizontal: GUTTER, paddingTop: space[2], paddingBottom: space[3] }}>
          <Pressable
            onPress={onAddressPress}
            accessibilityRole="button"
            accessibilityLabel={addressA11y}
            testID="home-address"
            className="flex-1 flex-row flex-wrap items-center active:opacity-70"
            style={{ minHeight: 44, marginRight: space[2] }}
          >
            <Text variant="footnote" style={{ marginRight: space[1] }}>Pickup at</Text>
            {addressLabel ? <Text variant="headline" style={{ flexShrink: 1 }}>{addressLabel}</Text> : null}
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
                <Text variant="caption" maxFontSizeMultiplier={1} style={{ color: colors.onPrimary }}>{unread > 9 ? "9+" : unread}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {/* ── Search bar. Above everything that arrives later, so it never moves under a finger. ── */}
        <Pressable
          onPress={() => router.navigate({ pathname: "/marketplace", params: { search: "1" } })}
          accessibilityRole="search"
          accessibilityLabel="Search stores and products"
          testID="home-search"
          className={`flex-row items-center ${large ? "rounded-3xl" : "rounded-full"} bg-navy-600 active:opacity-80`}
          style={{ marginHorizontal: GUTTER, marginBottom: space[4], paddingHorizontal: space[4], paddingVertical: space[3] }}
        >
          <Ionicons name="search" size={18} color={colors.inkMuted} />
          <Text variant="body" numberOfLines={large ? undefined : 1} style={{ marginLeft: space[2], flex: 1 }}>Search stores and products</Text>
        </Pressable>

        {/* ── A driver now, first. Only where one can really come, or while one is coming. ── */}
        {now.job ? <ActiveHero job={now.job} driver={now.driver} door={homeAddress.status === "ready" && now.job.addressId === homeAddress.id ? homeAddress : null} style={{ marginHorizontal: GUTTER, marginBottom: space[4] }} />
          : now.terms && homeAddress.status === "ready" ? <NowHero addressId={homeAddress.id} bags={bags} terms={now.terms} style={{ marginHorizontal: GUTTER, marginBottom: space[4] }} />
          : now.hold !== null ? <View testID="home-now-hold" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="bg-surface-2" style={{ height: now.hold, borderRadius: 24, marginHorizontal: GUTTER, marginBottom: space[4] }} /> : null}

        <ShopOnHome style={{ marginHorizontal: GUTTER, marginBottom: space[4] }} />

        {/* ── Service chips ── */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: GUTTER, gap: space[5] }}>
          {SERVICES.filter((s) => s.label !== "Rewards" || Boolean(points)).map((s) => (
            <Pressable key={s.label} onPress={() => (s.label === "Laundry" && (now.terms || now.job) ? router.push({ pathname: "/pickup-now", params: { bags: String(bags) } }) : router.push(s.href))} accessibilityRole="button" accessibilityLabel={s.label} className="items-center active:opacity-70" style={large ? { minWidth: CHIP } : { width: CHIP }}>
              <View className="rounded-full items-center justify-center" style={{ width: space[14], height: space[14], backgroundColor: `${tintOf(s)}${scheme === "dark" ? "24" : "14"}` }}>
                <Ionicons name={s.icon} size={24} color={tintOf(s)} />
              </View>
              <Text variant="caption" numberOfLines={1} adjustsFontSizeToFit={!large} style={{ marginTop: space[2], textAlign: "center" }}>{s.label}</Text>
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
            <HomeMap center={homeAddress.status === "ready" ? homeAddress : null} />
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

        <ImpactLine style={{ marginHorizontal: GUTTER, marginTop: SECTION }} />

        {/* ── Link retail accounts (from the original web app) ── */}
        <LocalStores style={{ marginHorizontal: GUTTER, marginTop: SECTION }} />
        {big.length === 0 ? null : <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <RetailLinkCard
            partners={big}
            onSeeAll={() => router.push("/link-accounts")}
            onOpenStore={(id) => void openRetailerSite(id)}
          />
        </View>}

        {/* ── In-flight order banner ── */}
        {inFlight ? (
          <Pressable
            onPress={() => router.push(inFlight.kind === "laundry" ? `/track?id=${inFlight.id}` : "/activity")}
            accessibilityRole="button"
            accessibilityLabel={`${inFlight.kind === "laundry" ? "Your laundry" : inFlight.title} is in progress. Track it`}
            className="active:opacity-90"
            style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
          >
            <Card className="flex-row items-center border-orange-500/40">
              <View className="rounded-full bg-orange-500 items-center justify-center" style={{ width: space[10] + space[1], height: space[10] + space[1] }}>
                <Ionicons name={inFlight.kind === "laundry" ? "shirt" : "cube"} size={20} color={colors.onPrimary} />
              </View>
              <View style={{ flex: 1, marginLeft: space[3] }}>
                <Text variant="headline">{inFlight.kind === "laundry" ? "Your laundry is in progress" : `${inFlight.title} is on the way`}</Text>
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
          testID="home-schedule"
          onPress={() => router.push("/schedule")}
          accessibilityRole="button"
          accessibilityLabel="Schedule a pickup"
          className="active:opacity-90"
          style={{ marginHorizontal: GUTTER, marginTop: SECTION }}
        >
          <Card>
            <View className={large ? "" : "flex-row items-center"} style={{ gap: large ? space[3] : 0 }}>
              <View className="rounded-2xl bg-navy-600 items-center justify-center" style={{ width: space[10] + space[1], height: space[10] + space[1] }}>
                <Ionicons name="calendar" size={20} color={colors.orange400} />
              </View>
              <View style={large ? undefined : { flex: 1, marginLeft: space[3] }}>
                <Text variant="headline">
                  {recurringActive ? `Your usual day is ${DAYL[recurringDay] ?? ""}` : pred?.weekday != null ? `You usually book ${DAYL[pred.weekday] ?? ""}s` : "Schedule a pickup"}
                </Text>
                <Text variant="caption" style={{ marginTop: space[1] }}>
                  {recurringActive ? "Tap to book your next one" : pred ? `Usually ${pred.typicalBags} ${pred.typicalBags === 1 ? "bag" : "bags"} · tap to book` : "Pay only for the bags that go out"}
                </Text>
              </View>
              <View className="rounded-full bg-orange-500" style={{ paddingHorizontal: space[4], paddingVertical: space[2], alignItems: "center" }}>
                <Text variant="label" style={{ color: colors.onPrimary }}>Schedule</Text>
              </View>
            </View>
          </Card>
        </Pressable>

        <View style={{ marginHorizontal: GUTTER, marginTop: SECTION }}>
          <PersonalSuggestions
            suggestions={suggestions}
            onAction={onSuggestion}
          />
        </View>

        {/* ── Promo rail ── */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: GUTTER, gap: space[3], marginTop: SECTION }}
        >
          <Pressable onPress={() => router.push("/schedule")} accessibilityRole="button" accessibilityLabel={`${dollars(bagTierPrice(1))} a bag. No subscription.`} className="active:opacity-90">
            <View className="rounded-2xl bg-orange-500" style={{ width: promoWidth, padding: space[4] }}>
              <Text variant="title2" style={{ color: colors.onPrimary }}>{dollars(bagTierPrice(1))} a bag.</Text>
              <Text variant="title2" style={{ color: colors.onPrimary }}>No subscription.</Text>
              <Text variant="caption" style={{ color: colors.onPrimary, marginTop: space[2] }}>Falls to {dollars(bagTierPrice(5))}/bag at 5+. Charged after we count the bags that go out.</Text>
            </View>
          </Pressable>
        </ScrollView>

        {/* ── Order again ── */}
        {lastLaundry ? (
          <View style={{ paddingHorizontal: GUTTER, marginTop: SECTION }}>
            <SectionHeader title="Order again" />
            <Pressable onPress={() => router.push({ pathname: "/schedule", params: scheduleRouteParams(reorderBags(lastLaundry), null) })} accessibilityRole="button" accessibilityLabel="Order again" className="active:opacity-90">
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

        {/* ── Points strip: only for someone who has points ── */}
        {!points ? null : <Pressable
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
      <OrderNowBar bags={bags} onOrder={orderNow} total={charge.amountCents / 100} title={now.terms || now.job ? "Schedule" : undefined} />
    </SafeAreaView>
  );
}
