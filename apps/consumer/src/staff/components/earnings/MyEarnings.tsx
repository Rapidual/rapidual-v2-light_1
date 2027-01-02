import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { addDays, dayLabel, daySpanLabel } from "@rapidual/shared";
import { Card, ListGroup, ListRow, Text, useScrollEnd } from "@rapidual/ui";
import { Figure, Figures } from "@/admin/parts";
import { LoadState } from "@/components/LoadState";
import { fetchEarnings, milesWord, spell, sumDays, totalCents, type Earnings, type PayPeriod, type Rates, type Sum } from "@/staff/data/driverPay";
import { formatUsd } from "@/staff/lib/money";
import { ocToday } from "@/staff/lib/ocDate";
import { weekEndOn, weekStartOn } from "@/staff/lib/earningsWeek";
import { useColors } from "@/theme/tokens";
import { EarningsHeader, PayRow, PeriodControl } from "./Chrome";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where the money came from. Only what there was. */
function From({ sum, topUps }: { sum: Sum; topUps: number }) {
  const rows = [
    { id: "laundry", title: "Laundry", detail: plural(sum.laundryStops, "stop"), cents: sum.laundryCents },
    { id: "store", title: "Store deliveries", detail: plural(sum.storeStops, "stop"), cents: sum.storeCents },
    { id: "bundle", title: "Stores with laundry", detail: plural(sum.bundled, "bonus", "bonuses"), cents: sum.bundleCents },
    { id: "trip", title: "Pick up now", detail: plural(sum.trips, "trip"), cents: sum.tripCents },
    { id: "miles", title: "Miles", detail: milesWord(sum.miles), cents: sum.milesCents },
    { id: "other", title: "Canceled pickups", detail: "The customer's fee is yours", cents: sum.otherCents },
    { id: "tips", title: "Tips", detail: "All of every tip is yours", cents: sum.tipCents },
    { id: "topup", title: "Guarantee top-up", detail: "Added after 14 days", cents: topUps },
  ].filter((r) => r.cents > 0);
  if (rows.length === 0) return null;
  return (
    <ListGroup className="mt-4" testID="earned-from">
      {rows.map((r) => <ListRow key={r.id} testID={`earned-${r.id}`} title={r.title} detail={r.detail} value={formatUsd(r.cents)} />)}
    </ListGroup>
  );
}

/** The Prop 22 guarantee, in the order a driver asks: am I over it, and if not, what happens. */
export function Guarantee({ p }: { p: PayPeriod }) {
  if (p.minutes === 0) return null;
  const under = p.topUpCents > 0;
  return (
    <Card className="mt-4" testID="guarantee">
      <Text variant="headline" accessibilityRole="header">{under ? (p.closed ? `We added ${formatUsd(p.topUpCents)}` : `${formatUsd(p.topUpCents)} under your guarantee`) : "You're over your guarantee"}</Text>
      <Text variant="body" className="mt-1">
        {p.closed ? (under ? "Your pay came in under your guarantee, so we made up the difference." : "Your pay beat your guarantee, so there was nothing to add.")
          : under ? `If it's still under on ${dayLabel(p.end)}, we add the difference.` : `If that changes by ${dayLabel(p.end)}, we add the difference.`}
      </Text>
      <View className="mt-4"><Figures>
        <Figure label="Your pay, without tips" value={formatUsd(p.earnedCents)} testID="guarantee-earned" />
        <Figure label="Guaranteed" value={formatUsd(p.floorCents)} testID="guarantee-floor" />
      </Figures></View>
      <Text variant="footnote" className="mt-4">{`${daySpanLabel(p.start, p.end)}, ${spell(p.minutes)} engaged and ${milesWord(p.miles)}. California's Prop 22 guarantees 120% of the minimum wage for that time, plus a rate for each mile.`}</Text>
    </Card>
  );
}

function HowPaid({ r }: { r: Rates }) {
  return (
    <View className="mt-6" testID="pay-rates">
      <Text variant="heading" accessibilityRole="header" className="mb-3">How you're paid</Text>
      <ListGroup>
        <ListRow title="Laundry stop" value={formatUsd(r.laundryStopCents)} />
        <ListRow title="Store stop" detail="The store, and the door" value={formatUsd(r.storeStopCents)} />
        <ListRow title="Store on a laundry trip" detail="For each store" value={formatUsd(r.bundledStoreCents)} />
        <ListRow title="Each engaged mile" value={formatUsd(r.mileCents)} />
        <ListRow title="Tips" value="All of it" />
      </ListGroup>
      <Text variant="footnote" className="mt-3">Engaged time starts when you accept a stop and ends when it's done, or when the bags are in at WashHQ.</Text>
    </View>
  );
}

type View3 = "today" | "week" | "past";
/** What a driver made: a day, a week, or the weeks before. Every number is the server's. */
export function MyEarnings() {
  const colors = useColors();
  const router = useRouter();
  const scrollEnd = useScrollEnd();
  const [view, setView] = useState<View3>("today");
  const [got, setGot] = useState<{ view: View3; data: Earnings | null } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const today = ocToday(), monday = weekStartOn(today);
  const load = useCallback(async () => {
    const start = weekStartOn(ocToday());
    const data = await (view === "today" ? fetchEarnings(ocToday(), ocToday()) : view === "week" ? fetchEarnings(start, weekEndOn(start)) : fetchEarnings(addDays(start, -28), addDays(start, -1)));
    // What's on screen stays when a refresh fails.
    setGot((was) => (data || was?.view !== view || !was.data ? { view, data } : was));
  }, [view]);
  useFocusEffect(useCallback(() => { void load(); const every = setInterval(() => void load(), 60_000); return () => clearInterval(every); }, [load]));
  const e = got?.view === view ? got.data : undefined;
  const sum = e ? sumDays(e.days) : null;
  const title = view === "today" ? dayLabel(today) : view === "week" ? daySpanLabel(monday, weekEndOn(monday)) : "The last four weeks";
  const stops = sum ? sum.laundryStops + sum.storeStops + sum.bundled + sum.trips : 0;
  const weeks = view === "past" && e ? [1, 2, 3, 4].map((n) => addDays(monday, -7 * n)).map((start) => ({ start, sum: sumDays(e.days.filter((d) => d.day >= start && d.day <= weekEndOn(start))) })) : [];
  return (
    <>
      <EarningsHeader />
      <PeriodControl value={view} onChange={setView} />
      {!e || !sum ? (
        <View className="px-5"><LoadState status={e === null ? "error" : "loading"} what="your earnings" testID="my-earnings" onRetry={() => { setGot(null); void load(); }} /></View>
      ) : (
        <ScrollView testID="my-earnings-ready" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.ink} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}>
          <Card elevated>
            <Text variant="subhead">{title}</Text>
            <Text variant="metric" className="mt-1" testID="my-earnings-total">{formatUsd(totalCents(sum) + e.topUpsCents)}</Text>
            <Text variant="body" className="mt-1">{sum.onlineMinutes > 0 || stops > 0 ? `${plural(sum.laundryStops + sum.storeStops, "stop")}${sum.onlineMinutes > 0 ? ` in ${spell(sum.onlineMinutes)} online` : ""}` : view === "today" ? "Nothing yet today." : "Nothing yet."}</Text>
            {sum.minutes > 0 ? <View className="mt-4"><Figures><Figure label="Engaged" value={spell(sum.minutes)} testID="my-engaged" /><Figure label="Engaged miles" value={sum.miles.toLocaleString("en-US", { maximumFractionDigits: 1 })} testID="my-miles" /></Figures></View> : null}
          </Card>
          <From sum={sum} topUps={e.topUpsCents} />
          {view === "past" ? (
            <ListGroup className="mt-4" testID="past-weeks">{weeks.map((w) => <ListRow key={w.start} title={daySpanLabel(w.start, weekEndOn(w.start))} detail={`${spell(w.sum.minutes)} engaged`} value={formatUsd(totalCents(w.sum))} onPress={() => router.push(`/(drive)/earnings/week/${w.start}`)} testID={`past-week-${w.start}`} />)}</ListGroup>
          ) : <Guarantee p={e.period} />}
          {view === "week" && e.days.length > 0 ? (
            <View className="mt-6">
              <Text variant="heading" accessibilityRole="header" className="mb-3">Day by day</Text>
              <ListGroup>{e.days.map((d) => <ListRow key={d.day} title={dayLabel(d.day)} detail={`${spell(d.minutes)} engaged, ${milesWord(d.miles)}`} value={formatUsd(totalCents(d))} onPress={() => router.push(`/(drive)/earnings/day/${d.day}`)} testID={`route-day-${d.day}`} />)}</ListGroup>
            </View>
          ) : null}
          <View className="mt-4"><PayRow /></View>
          {e.rates ? <HowPaid r={e.rates} /> : null}
        </ScrollView>
      )}
    </>
  );
}
