import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { dayLabel, monthYearLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, StatusChip, Text } from "@rapidual/ui";
import { exportBooks, exportTaxYear, fetchBooks, fetchTaxYear, GAPS, percentTyped, saveCosts, startBooks, type Board, type FileKind, type OrderProfit, type RouteProfit, type TaxYear } from "@/admin/books/data";
import { DASH, Figure, Figures } from "@/admin/parts";
import { centsTyped } from "@/admin/pay/data";
import { LoadState } from "@/components/LoadState";
import { PriceLine } from "@/components/OrderRows";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { ocToday } from "@/staff/lib/ocDate";
import { formatUsd } from "@/staff/lib/money";

const TABS = [{ key: "month", label: "Month" }, { key: "orders", label: "Orders" }, { key: "routes", label: "Routes" }, { key: "drivers", label: "1099s" }, { key: "costs", label: "Costs" }] as const;
type Tab = (typeof TABS)[number]["key"];
const monthOf = (iso: string) => `${iso.slice(0, 7)}-01`;
const step = (month: string, by: number) => { const d = new Date(`${month}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return d.toISOString().slice(0, 10); };
const usd = (n: number | null) => (n === null ? DASH : n < 0 ? `−${formatUsd(-n)}` : formatUsd(n));
const less = (n: number) => (n === 0 ? formatUsd(0) : `−${formatUsd(n)}`);
const FIRST = "2026-12-01";

/** Admin: what each order and route really made, the month's books, and what each driver was paid this year. */
export default function Books() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [tab, setTab] = useState<Tab>("month"), [month, setMonth] = useState(monthOf(ocToday()));
  const [got, setGot] = useState<Board | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchBooks(month); setGot((was) => found ?? (was && was !== "old" && was.month === month ? was : null)); }, [month]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const go = (by: number) => { setGot(undefined); setMonth((m) => step(m, by)); };
  if (!got || got === "old") return (
    <Screen>
      <Header title="Books" onBack={goBack} />
      {got === "old" ? <EmptyState testID="books-old" title="The server doesn't have this yet" body="Apply migration 0132 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="the books" testID="books" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  if (!got.on) return (
    <Screen>
      <Header title="Books" onBack={goBack} />
      <EmptyState testID="books-off" title="Books are off" body="Turn on books for your account first. docs/books.md says how." action={{ label: "Done", onPress: goBack }} />
    </Screen>
  );
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Books" onBack={goBack} />
      <View testID="books-screen">
        <Pills label="What to see" testID="books-tab" options={TABS} selected={tab} onSelect={(k) => setTab(k as Tab)} className="mb-4" />
        {got.test && tab !== "costs" && tab !== "drivers" ? <Card className="mb-4 border border-danger" testID="books-test"><Text variant="headline" className="text-danger">Test money</Text><Text variant="body" className="mt-1">{got.starts ? `Real money starts ${dayLabel(got.starts)}. These are from before.` : "Nothing here is real until you say when real money began, under Costs."}</Text></Card> : null}
        {tab === "month" || tab === "orders" || tab === "routes" ? (
          <View className="flex-row flex-wrap items-center justify-between mb-4" style={{ gap: 8 }}>
            <Text variant="title2" accessibilityRole="header">{monthYearLabel(got.month)}</Text>
            <View className="flex-row" style={{ gap: 8 }}>
              {month > FIRST ? <Button title="Earlier" variant="secondary" size="md" onPress={() => go(-1)} testID="books-earlier" /> : null}
              {month < monthOf(ocToday()) ? <Button title="Later" variant="secondary" size="md" onPress={() => go(1)} testID="books-later" /> : null}
            </View>
          </View>
        ) : null}
        {tab === "month" ? <Month b={got} /> : tab === "orders" ? <Orders b={got} /> : tab === "routes" ? <Routes rows={got.routes} /> : tab === "drivers" ? <Drivers /> : <CostsTab b={got} onSaved={load} />}
      </View>
    </Screen>
  );
}

function Month({ b }: { b: Board }) {
  const [busy, setBusy] = useState<FileKind | null>(null), [problem, setProblem] = useState<string | null>(null);
  const s = b.sum, gaps = s.orders - s.known, take = async (kind: FileKind) => { setBusy(kind); setProblem(await exportBooks(b.month, kind)); setBusy(null); };
  if (s.orders === 0) return <><EmptyState testID="books-none" title="No finished orders this month" body="An order counts the day it's back at the door." action={{ label: "Get the journal", onPress: () => void take("journal") }} />{problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}</>;
  return (
    <>
      <Card elevated className="mb-4">
        <Figures>
          <Figure label="Our revenue" value={formatUsd(s.service_cents)} note={`${s.orders} finished ${s.orders === 1 ? "order" : "orders"}`} testID="books-service" />
          <Figure label="Profit" value={usd(s.margin)} note={gaps > 0 ? `From the ${s.known} we know all of` : undefined} testID="books-margin" />
          <Figure label="Of each dollar" value={s.margin !== null && s.margin_service_cents > 0 ? `${Math.round((100 * s.margin) / s.margin_service_cents)}¢` : DASH} />
          <Figure label="Spent at stores for customers" value={formatUsd(s.store_cents)} note="Not our revenue" testID="books-store" />
        </Figures>
      </Card>
      {gaps > 0 || b.look > 0 || b.oldCarts > 0 ? (
        <Card className="mb-4" testID="books-gaps">
          <Text variant="headline">Before you trust the total</Text>
          {b.missing.map((m) => <Text key={m.why} variant="body" className="mt-2">{`${m.why}: ${m.n} ${m.n === 1 ? "order" : "orders"}`}</Text>)}
          {b.look > 0 ? <Text variant="body" className="mt-2 text-danger" testID="books-look">{`${b.look} ${b.look === 1 ? "entry doesn't" : "entries don't"} add up. Find "Needs a look" in the entries file.`}</Text> : null}
          {b.oldCarts > 0 ? <Text variant="body" className="mt-2">{`${b.oldCarts} orders from the first version of Shop aren't in here.`}</Text> : null}
        </Card>
      ) : null}
      <Card className="mb-4">
        <Text variant="headline" className="mb-2">Finished orders</Text>
        <PriceLine label="Laundry, at list price" value={formatUsd(s.laundry_cents)} />
        {s.trip_cents > 0 ? <PriceLine label="Trip and night fees" value={formatUsd(s.trip_cents)} /> : null}
        <PriceLine label="Store delivery" value={formatUsd(s.delivery_cents)} />
        {s.commission_cents > 0 ? <PriceLine label="Local store commission" value={formatUsd(s.commission_cents)} /> : null}
        <PriceLine label="Discounts" value={less(s.discount_cents)} />
        <PriceLine label="Our revenue" value={formatUsd(s.service_cents)} />
        <View className="h-px bg-line my-2" />
        <PriceLine label="Refunds" value={less(s.refund_cents + s.given_cents)} />
        <PriceLine label={s.feeExact ? "Stripe" : "Stripe, some by the rate"} value={less(s.stripe_cents)} />
        <PriceLine label="Drivers" value={less(s.driver_cents)} />
        <PriceLine label="Prop 22 guarantee" value={less(s.prop22_cents)} />
        <PriceLine label="Washing" value={less(s.wash_cents)} />
        <Text variant="footnote" className="mt-3">{`Tips of ${formatUsd(s.tip_cents)} went to drivers. They're not ours, so they're not here.`}</Text>
      </Card>
      <Text variant="heading" accessibilityRole="header" className="mb-1">For your CPA</Text>
      <Text variant="body" className="mb-3">The journal is ready for QuickBooks: one entry a day, and every entry balances.</Text>
      <Button title="Journal file" loading={busy === "journal"} disabled={busy !== null} onPress={() => void take("journal")} testID="books-journal" />
      <Button title="Every entry" variant="secondary" className="mt-3" loading={busy === "entries"} disabled={busy !== null} onPress={() => void take("entries")} testID="books-entries" />
      <Button title="Profit by order" variant="secondary" className="mt-3" loading={busy === "orders"} disabled={busy !== null} onPress={() => void take("orders")} testID="books-orders" />
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="books-problem">{problem}</Text> : null}
    </>
  );
}

function Orders({ b }: { b: Board }) {
  if (b.orders.length === 0) return <Text variant="body" testID="books-no-orders">No finished orders this month.</Text>;
  return <>{b.orders.map((o) => <OrderCard key={o.id} o={o} />)}{b.sum.orders > b.orders.length ? <Text variant="body">{`The newest ${b.orders.length}. The file has all ${b.sum.orders}.`}</Text> : null}</>;
}
function OrderCard({ o }: { o: OrderProfit }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mb-3" testID={`profit-${o.id}`}>
      <Text variant="headline">{`#${o.code}, ${o.kind === "laundry" ? `${o.bags ?? "?"} ${o.bags === 1 ? "bag" : "bags"}` : o.riding ? "store order, with laundry" : "store order"}`}</Text>
      <Text variant="footnote" className="mt-0.5">{dayLabel(o.day)}</Text>
      <View className="mt-3"><Figures>
        <Figure label="Our revenue" value={formatUsd(o.service)} />
        <Figure label="Profit" value={usd(o.margin)} testID={`profit-margin-${o.id}`} />
      </Figures></View>
      {o.missing.map((m) => <Text key={m} variant="body" className="mt-2">{GAPS[m] ?? m}</Text>)}
      {open ? (
        <View className="mt-3">
          {o.discount > 0 ? <PriceLine label="Discount" value={less(o.discount)} /> : null}
          {o.store > 0 ? <PriceLine label="Spent at the store for them" value={formatUsd(o.store)} /> : null}
          {o.refund + o.given > 0 ? <PriceLine label="Refunded" value={less(o.refund + o.given)} /> : null}
          <PriceLine label={o.exact ? "Stripe" : "Stripe, by the rate"} value={o.stripe === null ? DASH : less(o.stripe)} />
          <PriceLine label="Driver, with miles" value={less(o.driver)} />
          <PriceLine label="Prop 22 guarantee" value={less(o.prop22)} />
          {o.kind === "laundry" ? <PriceLine label="Washing" value={o.wash === null ? DASH : less(o.wash)} /> : null}
          <PriceLine label="Charged in all" value={formatUsd(o.charged)} />
        </View>
      ) : <Button title="Line by line" variant="secondary" size="md" className="mt-3" onPress={() => setOpen(true)} testID={`profit-open-${o.id}`} />}
    </Card>
  );
}
function Routes({ rows }: { rows: readonly RouteProfit[] }) {
  if (rows.length === 0) return <Text variant="body" testID="books-no-routes">No routes this month.</Text>;
  return <>{rows.map((r) => (
    <Card key={r.key} className="mb-3" testID={`route-${r.key}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="headline">{`${dayLabel(r.day)}, ${r.name}`}</Text>
        {r.dual ? <StatusChip label="Laundry and stores" tone="primary" /> : null}
      </View>
      <Text variant="body" className="mt-1">{`${r.stops} ${r.stops === 1 ? "stop" : "stops"}, ${r.laundry} laundry and ${r.store} store`}</Text>
      <View className="mt-3"><Figures>
        <Figure label="Its part of our revenue" value={formatUsd(r.service)} />
        <Figure label="Driver" value={formatUsd(r.driver)} />
        <Figure label="Profit" value={usd(r.margin)} />
        <Figure label="For each stop" value={r.margin === null ? DASH : usd(Math.round(r.margin / r.stops))} />
      </Figures></View>
      {r.unknown > 0 ? <Text variant="footnote" className="mt-3">{`${r.unknown} ${r.unknown === 1 ? "stop is" : "stops are"} for orders that aren't finished, or are missing a cost.`}</Text> : null}
    </Card>
  ))}</>;
}

function Drivers() {
  const now = Number(ocToday().slice(0, 4)), [year, setYear] = useState(now), [got, setGot] = useState<TaxYear | "old" | null | undefined>(undefined), [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => { setGot((await fetchTaxYear(year))); }, [year]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const years = Array.from({ length: now - 2025 }, (_, i) => ({ key: String(now - i), label: String(now - i) }));
  return (
    <View testID="tax-year">
      {years.length > 1 ? <Pills label="Year" testID="tax-year" options={years} selected={String(year)} onSelect={(k) => { setGot(undefined); setYear(Number(k)); }} className="mb-4" /> : null}
      {!got || got === "old" ? <LoadState status={got === undefined ? "loading" : "error"} what="driver pay" testID="tax" onRetry={() => { setGot(undefined); void load(); }} /> : (
        <>
          <Text variant="body" className="mb-4">{`A driver paid ${formatUsd(got.limit)} or more in ${got.year} gets a 1099-NEC by January 31. It counts what was sent to them that year, not what they earned.${got.limitKnown ? "" : ` That's the ${got.year - 1} number. The IRS changes it each year, so check before you file.`}`}</Text>
          {got.drivers.length === 0 ? <Text variant="body" testID="tax-none">No driver has been paid this year.</Text> : got.drivers.map((d) => (
            <Card key={d.id} className="mb-3" testID={`tax-${d.id}`}>
              <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
                <Text variant="headline">{d.name}</Text>
                <StatusChip label={d.needsForm ? "Needs a 1099" : "Under the line"} tone={d.needsForm ? "accent" : "neutral"} />
              </View>
              <View className="mt-3"><Figures>
                <Figure label="Paid" value={formatUsd(d.paid)} note={`${d.payouts} ${d.payouts === 1 ? "payout" : "payouts"}`} testID={`tax-paid-${d.id}`} />
                <Figure label="Tips in that" value={formatUsd(d.tips)} />
                <Figure label="Top-ups in that" value={formatUsd(d.topUps)} />
                <Figure label="Earned, not paid yet" value={formatUsd(d.owed)} />
              </Figures></View>
              {d.needsForm && !d.stripeReady ? <Text variant="body" className="mt-3 text-danger">Stripe doesn't have their tax details yet. Ask them to finish Payouts in the app.</Text> : null}
              {d.test > 0 ? <Text variant="footnote" className="mt-3">{`${formatUsd(d.test)} more was test money. It isn't counted.`}</Text> : null}
            </Card>
          ))}
          {got.drivers.length > 0 ? <Button title="1099 file" onPress={() => void exportTaxYear(got).then(setProblem)} testID="tax-export" /> : null}
          {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
        </>
      )}
    </View>
  );
}

const plain = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
function CostsTab({ b, onSaved }: { b: Board; onSaved: () => Promise<void> }) {
  const today = ocToday(), STARTS = [{ key: monthOf(today), label: dayLabel(monthOf(today)) }, { key: today, label: "Today" }].filter((s, i, all) => all.findIndex((x) => x.key === s.key) === i);
  const [wash, setWash] = useState(plain(b.costs?.wash ?? null)), [rate, setRate] = useState(b.costs?.bps != null ? String(b.costs.bps / 100) : ""), [fixed, setFixed] = useState(plain(b.costs?.fixed ?? null)), [note, setNote] = useState(""), [from, setFrom] = useState(STARTS[0]!.key);
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const w = wash.trim() ? centsTyped(wash) : null, r = rate.trim() ? percentTyped(rate) : null, f = fixed.trim() ? centsTyped(fixed) : null;
  const badWash = wash.trim() !== "" && w === null, badRate = rate.trim() !== "" && r === null, badFixed = fixed.trim() !== "" && f === null, half = (r === null) !== (f === null);
  const ready = !badWash && !badRate && !badFixed && !half && (w !== null || r !== null) && note.trim().length > 1;
  const run = async (what: Promise<string | null>, ok: string) => { setBusy(true); const no = outcome(await what); setBusy(false); setSaid({ text: no ?? ok, bad: no !== null }); if (!no) await onSaved(); };
  return (
    <View testID="books-costs">
      <Text variant="heading" accessibilityRole="header" className="mb-1">What things cost us</Text>
      <Text variant="body" className="mb-4">{b.costs && (b.costs.wash !== null || b.costs.bps !== null) ? `In use since ${dayLabel(b.costs.from)}.` : "Not set yet, so no laundry order shows a profit."}</Text>
      <Input label="Washing one bag" value={wash} onChangeText={setWash} keyboardType="decimal-pad" placeholder="From the invoice" error={badWash ? "Type an amount, like 2.10" : undefined} testID="cost-wash" />
      <Input label="Stripe's percent" value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="From your Stripe account" error={badRate ? "Type a percent, like 2.9" : undefined} testID="cost-rate" />
      <Input label="Stripe's cents for each charge" value={fixed} onChangeText={setFixed} keyboardType="decimal-pad" placeholder="From your Stripe account" error={badFixed ? "Type an amount, like 0.30" : half ? "Fill in both of Stripe's" : undefined} testID="cost-fixed" />
      <Text variant="footnote" className="-mt-2 mb-4">Only used until Stripe tells us its own fee for a charge.</Text>
      <Input label="Where these came from" value={note} onChangeText={setNote} maxLength={300} placeholder="An invoice, or a page in Stripe" testID="cost-note" />
      <Text variant="label" className="mt-2 mb-2">Starts</Text>
      <Pills label="Starts" testID="cost-from" options={STARTS} selected={from} onSelect={setFrom} />
      <Button title="Save costs" className="mt-6" disabled={!ready} loading={busy} onPress={() => void run(saveCosts({ from, wash: w, bps: r, fixed: f, note: note.trim() }), "Saved.")} testID="cost-save" />
      <Text variant="heading" accessibilityRole="header" className="mt-8 mb-1">Real money</Text>
      <Text variant="body" className="mb-3">{b.starts ? `Real since ${dayLabel(b.starts)}. Anything before that says test.` : "Every file says TEST until you move Stripe to real money and tap this on that day."}</Text>
      {b.starts ? <Button title="Go back to test" variant="secondary" loading={busy} onPress={() => void run(startBooks(null), "Every file says TEST again.")} testID="books-unstart" /> : <Button title="Real money starts today" variant="secondary" loading={busy} onPress={() => void run(startBooks(today), "Saved. Files from today on are real.")} testID="books-start" />}
      {said ? <Text variant="body" accessibilityRole="alert" testID="cost-said" className={`mt-4 ${said.bad ? "text-danger" : ""}`}>{said.text}</Text> : null}
    </View>
  );
}
