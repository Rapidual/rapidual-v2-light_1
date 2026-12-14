import { useEffect, useState } from "react";
import { View, Pressable, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { Text, Card } from "@rapidual/ui";
import { currency, predictPickup, bagTierPrice, quoteLaundryCharge } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { useSession } from "@/store/session";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";
import { useLoyalty } from "@/store/loyalty";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useActivity } from "@/store/activity";
import { PICKUP_HISTORY } from "@/mock/history";
import { fetchPickupHistory } from "@/data/repo";
import { fetchAddresses } from "@/lib/addresses";
import { toHomeAddress, type HomeAddressView } from "@/lib/homeAddress";
import { applicablePromo, scheduleRouteParams } from "@/lib/scheduleParams";
import { QuickOrderCard, OrderNowBar } from "@/components/order/QuickOrderCard";
import { SavingsCard } from "@/components/SavingsPanel";
import { PromoCodeEntry } from "@/components/PromoCodeEntry";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import { buildSuggestions, suggestionStats, type SuggestionAction } from "@/lib/suggestions";
import { RetailLinkCard } from "@/components/retail/RetailLinkCard";
import { ChargeAttention } from "@/components/PaymentNeeded";
import { useChargeAttention } from "@/hooks/useChargeAttention";
import { HomeMap } from "@/components/home/HomeMap";

/** Service categories — the DoorDash-style icon row. */
const SERVICES: { label: string; icon: keyof typeof Ionicons.glyphMap; href: Href; tint: string }[] = [
  { label: "Laundry", icon: "shirt", href: "/schedule", tint: "#FF6B2C" },
  { label: "Marketplace", icon: "storefront", href: "/marketplace", tint: "#0E9F6E" },
  { label: "Standing Pickup", icon: "repeat", href: "/recurring", tint: "#2563EB" },
  { label: "Rewards", icon: "gift", href: "/rewards", tint: "#DB2777" },
];

const DAYL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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
  const inFlight = activity.find((a) => a.status === "in_progress");
  const lastLaundry = activity.find((a) => a.kind === "laundry" && a.status === "completed");

  const [history, setHistory] = useState(PICKUP_HISTORY);
  useEffect(() => { void fetchPickupHistory().then((h) => h && setHistory(h)); }, []);
  const pred = predictPickup(history);

  // Bag count picked right on Home (the original web app's flow). Order Now
  // carries it into the schedule flow, which skips straight to address.
  const [bags, setBags] = useState(1);
  // Promo entered under Real Order Price rides along into the schedule flow.
  const [promo, setPromo] = useState<string | null>(null);
  const shownPromo = applicablePromo(promo, bags);
  const charge = quoteLaundryCharge(bags, shownPromo);
  const suggestions = buildSuggestions({ history, items: activity, recurringActive });
  const onSuggestion = (a: SuggestionAction) => {
    if (a.kind === "bags") setBags(a.bags);
    else if (a.kind === "promo") setPromo(applicablePromo(a.code, bags));
    else if (a.kind === "schedule") router.push({ pathname: "/schedule", params: scheduleRouteParams(a.bags, null) });
    else if (a.kind === "store") router.push(`/retailer/${a.retailerId}`);
    else router.push("/recurring");
  };
  const orderNow = () =>
    router.push({ pathname: "/schedule", params: scheduleRouteParams(bags, shownPromo) });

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

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1" contentContainerClassName="pb-28" showsVerticalScrollIndicator={false}>
        {/* ── Deliver-to pill + bell (the Uber Eats header) ── */}
        <View className="flex-row items-center justify-between px-5 pt-2 pb-3">
          <Pressable
            onPress={onAddressPress}
            accessibilityRole="button"
            accessibilityLabel={addressA11y}
            testID="home-address"
            className="flex-row items-center active:opacity-70"
          >
            <Text variant="caption" className="text-ink-muted mr-1">Pickup at</Text>
            {addressLabel ? <Text variant="body" className="font-bold">{addressLabel}</Text> : null}
            <Ionicons name="chevron-down" size={16} color={colors.ink} style={{ marginLeft: 2 }} />
          </Pressable>
          <Pressable
            onPress={() => router.push("/notifications")}
            className="w-10 h-10 rounded-full bg-navy-600 items-center justify-center"
            hitSlop={8}
          >
            <Ionicons name="notifications-outline" size={20} color={colors.ink} />
            {unread > 0 ? (
              <View className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-orange-500 items-center justify-center">
                <Text className="text-white text-[10px] font-bold">{unread}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {/* ── Search bar ── */}
        <Pressable
          onPress={() => router.push("/marketplace")}
          className="mx-5 mb-4 flex-row items-center rounded-full bg-navy-600 px-4 py-3.5 active:opacity-80"
        >
          <Ionicons name="search" size={18} color={colors.inkMuted} />
          <Text variant="body" className="text-ink-faint ml-2">Search Target, Home Depot, laundry…</Text>
        </Pressable>

        {/* ── Service chips ── */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-5 gap-5 pb-1">
          {SERVICES.map((s) => (
            <Pressable key={s.label} onPress={() => router.push(s.href)} className="items-center w-[68px] active:opacity-70">
              <View className="w-14 h-14 rounded-full items-center justify-center" style={{ backgroundColor: `${s.tint}14` }}>
                <Ionicons name={s.icon} size={24} color={s.tint} />
              </View>
              <Text variant="caption" className="text-ink mt-1.5 text-center font-medium" numberOfLines={2}>{s.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* ── Greeting ── */}
        <View className="px-5 mt-4">
          <Text variant="title" className="text-[26px]">{greeting()}, {firstName}</Text>
        </View>

        {attentionVisible ? (
          <ChargeAttention
            className="mx-5 mt-4"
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
        ) : null}

        <Pressable
          onPress={orderNow}
          accessibilityRole="button"
          accessibilityLabel="Map, book a pickup"
          testID="home-map"
          className="mx-5 mt-4 active:opacity-90"
        >
          <View className="rounded-2xl bg-navy-700 border border-navy-500 overflow-hidden" style={{ height: 168 }}>
            <HomeMap lat={homeAddress.status === "ready" ? homeAddress.lat : null} lng={homeAddress.status === "ready" ? homeAddress.lng : null} />
          </View>
        </Pressable>

        {/* ── Quick laundry order (from the original web app) ── */}
        <QuickOrderCard
          bags={bags}
          onBagsChange={setBags}
          suggestedBags={pred?.typicalBags ?? null}
          onOrder={orderNow}
        />

        {/* ── Environmental & cost savings (from the original web app) ── */}
        <View className="mx-5 mt-4">
          <SavingsCard
            bagCount={bags}
            orderTotal={charge.amountCents / 100}
            footer={<PromoCodeEntry applied={shownPromo} discount={charge.discountCents / 100} onApply={setPromo} />}
          />
        </View>

        {/* ── Link retail accounts (from the original web app) ── */}
        <View className="mx-5 mt-4">
          <RetailLinkCard
            onSeeAll={() => router.push("/link-accounts")}
            onOpenStore={(id) => router.push(`/retailer/${id}`)}
            onOpenMarketplace={() => router.push("/marketplace")}
          />
        </View>

        {/* ── In-flight order banner ── */}
        {inFlight ? (
          <Pressable onPress={() => router.push(inFlight.kind === "laundry" ? "/track" : "/activity")} className="mx-5 mt-4 active:opacity-90">
            <Card className="flex-row items-center border-orange-500/40">
              <View className="w-11 h-11 rounded-full bg-orange-500 items-center justify-center">
                <Ionicons name={inFlight.kind === "laundry" ? "shirt" : "cube"} size={20} color="#FFFFFF" />
              </View>
              <View className="flex-1 ml-3">
                <Text variant="heading" className="text-base">{inFlight.title} is on the way</Text>
                <Text variant="caption" className="text-ink-muted mt-0.5">{inFlight.subtitle} · {inFlight.date}</Text>
              </View>
              <View className="flex-row items-center">
                <Text variant="label" className="text-orange-400 font-bold mr-1">Track</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.orange400} />
              </View>
            </Card>
          </Pressable>
        ) : null}

        {/* ── Predicted pickup (smart banner) ── */}
        <Pressable onPress={() => router.push("/schedule")} className="mx-5 mt-4 active:opacity-90">
          <Card>
            <View className="flex-row items-center">
              <View className="w-11 h-11 rounded-2xl bg-navy-600 items-center justify-center">
                <Ionicons name="calendar" size={20} color={colors.orange400} />
              </View>
              <View className="flex-1 ml-3">
                <Text variant="heading" className="text-base">
                  {recurringActive ? `Standing pickup ${DAYL[recurringDay] ?? ""}` : pred ? `You usually order ${DAYL[pred.weekday] ?? ""}s` : "Schedule a pickup"}
                </Text>
                <Text variant="caption" className="text-ink-muted mt-0.5">
                  {recurringActive ? "We'll be there — add bags anytime" : pred ? `${pred.typicalBags} bags predicted · one tap to schedule` : "Pay only for the bags that go out"}
                </Text>
              </View>
              <View className="rounded-full bg-orange-500 px-4 py-2">
                <Text className="text-white font-bold text-sm">Schedule</Text>
              </View>
            </View>
          </Card>
        </Pressable>

        {/* ── Personalized for You (original web app) ── */}
        <View className="mx-5 mt-5">
          <PersonalSuggestions suggestions={suggestions} stats={suggestionStats(activity)} onAction={onSuggestion} />
        </View>

        {/* ── Promo rail ── */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-5 gap-3 mt-5">
          <Pressable onPress={() => router.push("/schedule")} className="active:opacity-90">
            <View className="w-[250px] rounded-2xl bg-orange-500 p-4">
              <Text className="text-white text-xl font-extrabold">$7 a bag.</Text>
              <Text className="text-white text-xl font-extrabold">No subscription.</Text>
              <Text className="text-white/80 text-xs mt-1.5">Falls to {currency(bagTierPrice(5))}/bag at 5+. Charged after we count the bags that go out.</Text>
            </View>
          </Pressable>
          <Pressable onPress={() => router.push("/refer")} className="active:opacity-90">
            <View className="w-[250px] rounded-2xl bg-[#17181C] p-4">
              <Text className="text-white text-xl font-extrabold">Give $7, get $7</Text>
              <Text className="text-white/70 text-xs mt-1.5">One free bag for you and every friend who tries Rapidual</Text>
            </View>
          </Pressable>
          <Pressable onPress={() => router.push("/marketplace")} className="active:opacity-90">
            <View className="w-[250px] rounded-2xl bg-[#0E9F6E] p-4">
              <Text className="text-white text-xl font-extrabold">Same-day, from stores near you</Text>
              <Text className="text-white/80 text-xs mt-1.5">Your order rides the laundry route — 5 to 10 miles, not 50</Text>
            </View>
          </Pressable>
        </ScrollView>

        {/* ── Order again ── */}
        {lastLaundry ? (
          <View className="px-5 mt-6">
            <Text variant="heading">Order again</Text>
            <Pressable onPress={() => router.push("/schedule")} className="mt-3 active:opacity-90">
              <Card className="flex-row items-center">
                <View className="w-11 h-11 rounded-2xl bg-navy-600 items-center justify-center">
                  <Ionicons name="refresh" size={20} color={colors.ink} />
                </View>
                <View className="flex-1 ml-3">
                  <Text variant="body" className="font-semibold">{lastLaundry.subtitle.split(" · ")[0]} · Laundry</Text>
                  <Text variant="caption" className="text-ink-muted mt-0.5">Last order {currency(lastLaundry.amount)} · {lastLaundry.date}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
              </Card>
            </Pressable>
          </View>
        ) : null}

        {/* ── Partner stores ── */}
        <View className="px-5 mt-6 flex-row items-center justify-between">
          <Text variant="heading">Stores on your route</Text>
          <Pressable onPress={() => router.push("/marketplace")} hitSlop={8}>
            <Text variant="label" className="text-orange-400 font-bold">See all</Text>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-5 gap-3 mt-3">
          {pilotPartners.map((p) => (
            <Pressable key={p.id} onPress={() => router.push(`/retailer/${p.id}`)} className="active:opacity-90">
              <View className="w-[150px] rounded-2xl bg-navy-700 border border-navy-500 p-3">
                <View className="w-12 h-12 rounded-full items-center justify-center" style={{ backgroundColor: `${p.accent}18` }}>
                  <Text className="font-extrabold text-base" style={{ color: p.accent }}>{p.short}</Text>
                </View>
                <Text variant="body" className="font-semibold mt-2" numberOfLines={1}>{p.name}</Text>
                <View className="flex-row items-center mt-1">
                  <Ionicons name="flash" size={12} color={colors.success} />
                  <Text variant="caption" className="text-success ml-1 font-medium">Arrives today</Text>
                </View>
              </View>
            </Pressable>
          ))}
        </ScrollView>

        {/* ── Points strip ── */}
        <Pressable onPress={() => router.push("/rewards")} className="mx-5 mt-6 active:opacity-90">
          <View className="flex-row items-center rounded-2xl bg-navy-600 px-4 py-3">
            <Ionicons name="star" size={18} color={colors.orange400} />
            <Text variant="body" className="font-semibold ml-2 flex-1">{points.toLocaleString()} Rapid Points</Text>
            <Text variant="caption" className="text-ink-muted">Redeem</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
          </View>
        </Pressable>
      </ScrollView>
      <OrderNowBar bags={bags} onOrder={orderNow} total={charge.amountCents / 100} />
    </SafeAreaView>
  );
}
