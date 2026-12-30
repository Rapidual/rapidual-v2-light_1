import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { addDays, dayLabel, daySpanLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { centsTyped, exportPayroll, fetchBoard, fixMiles, saveRates, type DriverPeriod, type OpsRates, type PayBoard } from "@/admin/pay/data";
import { Figure, Figures, Segments } from "@/admin/parts";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { milesWord, spell, sumDays, type PayDay } from "@/staff/data/driverPay";
import { formatUsd } from "@/staff/lib/money";

const TABS = [{ id: "drivers", label: "Drivers" }, { id: "rates", label: "Rates" }] as const;
type Tab = (typeof TABS)[number]["id"];

/** Ops: what a stop and a mile pay, and each driver's 14 days against the Prop 22 guarantee. */
export default function DriverPayroll() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [tab, setTab] = useState<Tab>("drivers");
  const [start, setStart] = useState<string | null>(null);
  const [board, setBoard] = useState<PayBoard | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchBoard(start); setBoard((was) => found ?? (was && was !== "old" ? was : null)); }, [start]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!board || board === "old") {
    return (
      <Screen>
        <Header title="Driver pay" onBack={goBack} />
        {board === "old" ? <EmptyState testID="driver-pay-old" title="The server doesn't have this yet" body="Apply migration 0125 first." action={{ label: "Done", onPress: goBack }} />
          : <LoadState status={board === null ? "error" : "loading"} what="driver pay" testID="driver-pay" onRetry={() => { setBoard(undefined); void load(); }} />}
      </Screen>
    );
  }
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Driver pay" onBack={goBack} />
      <View testID="driver-pay-screen">
        <Segments label="What to see" options={TABS} value={tab} onChange={setTab} />
        {!board.enabled ? <Text variant="body" className="mb-4" testID="driver-pay-off">Route pay is off. Nothing here is owed until it's turned on.</Text> : null}
        {tab === "rates" ? <RatesTab board={board} onSaved={load} /> : <DriversTab board={board} onChange={load} onPeriod={setStart} />}
      </View>
    </Screen>
  );
}

const FIELDS = [
  { key: "laundryStopCents", id: "laundry", label: "Laundry stop", note: "A pickup or a return, and a try when nobody's home" },
  { key: "storeStopCents", id: "store", label: "Store stop", note: "On a store order by itself: the store, and the door" },
  { key: "bundledStoreCents", id: "bundle", label: "Store on a laundry trip", note: "For each store picked up on the way" },
  { key: "mileCents", id: "mile", label: "Engaged mile", note: "Measured by the driver's phone" },
] as const;
type Key = (typeof FIELDS)[number]["key"];
const plain = (cents: number): string => (cents / 100).toFixed(2);

function RatesTab({ board, onSaved }: { board: PayBoard; onSaved: () => Promise<void> }) {
  const now = board.next ?? board.rates;
  const [typed, setTyped] = useState<Record<Key, string>>(() => Object.fromEntries(FIELDS.map((f) => [f.key, now ? plain(now[f.key]) : ""])) as Record<Key, string>);
  const starts = (board.rates || board.next ? [{ key: addDays(board.today, 1), label: "Tomorrow" }, { key: addDays(board.start, 14), label: dayLabel(addDays(board.start, 14)) }].filter((s, i) => i === 0 || s.key !== addDays(board.today, 1)) : [{ key: board.today, label: "Today" }, { key: addDays(board.today, 1), label: "Tomorrow" }]);
  const [picked, setFrom] = useState(starts[0]!.key);
  // Saving the first rates takes "Today" off the list.
  const from = starts.some((s) => s.key === picked) ? picked : starts[0]!.key;
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const cents = Object.fromEntries(FIELDS.map((f) => [f.key, centsTyped(typed[f.key])])) as Record<Key, number | null>;
  const ready = FIELDS.every((f) => cents[f.key] !== null);
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const problem = outcome(await saveRates(from, cents as Record<Key, number>));
    setBusy(false);
    setSaid({ text: problem ?? "Saved. Drivers see it the day it starts.", bad: problem !== null });
    if (!problem) await onSaved();
  };
  return (
    <>
      {board.rates ? <Now title="Today" r={board.rates} /> : <Text variant="body" className="mb-4" testID="rates-none">No rates yet. Drivers earn nothing for routes until you save some.</Text>}
      {board.next ? <Now title={`From ${dayLabel(board.next.from)}`} r={board.next} /> : null}
      <Card className="mb-4" testID="rates-tune">
        <Text variant="headline">{board.bundled === 0 ? "No bundled store orders yet" : `${board.bundled} bundled store ${board.bundled === 1 ? "order" : "orders"} delivered`}</Text>
        <Text variant="body" className="mt-1">{board.bundled < 10 ? "Look at the bundled rate again after 10." : "That's enough to look at the bundled rate again."}</Text>
      </Card>
      <Text variant="heading" accessibilityRole="header" className="mb-1">New rates</Text>
      <Text variant="body" className="mb-4">In dollars. All of every tip goes to the driver, so there's nothing to set for tips.</Text>
      {FIELDS.map((f) => <View key={f.key}><Input label={f.label} accessibilityHint={f.note} value={typed[f.key]} onChangeText={(v) => { setSaid(null); setTyped((was) => ({ ...was, [f.key]: v })); }} keyboardType="decimal-pad" maxLength={7} error={typed[f.key] !== "" && cents[f.key] === null ? "Type an amount, like 4.00" : undefined} testID={`rate-${f.id}`} /><Text variant="footnote" className="-mt-2 mb-4">{f.note}</Text></View>)}
      <Text variant="label" className="mt-2 mb-2">Starts</Text>
      <Pills label="Starts" testID="rates-from" options={starts} selected={from} onSelect={setFrom} />
      <Text variant="footnote" className="mt-4">{`The guarantee under these is the law's: 120% of ${formatUsd(board.law.wageCents)} an hour, plus ${formatUsd(board.law.mileCents)} a mile today. It changes by itself on January 1.`}</Text>
      {said ? <Text variant="body" accessibilityRole="alert" testID="rates-said" className={`mt-4 ${said.bad ? "text-danger" : ""}`}>{said.text}</Text> : null}
      <Button title="Save rates" className="mt-4" disabled={!ready} loading={busy} onPress={() => void save()} testID="rates-save" />
    </>
  );
}
const Now = ({ title, r }: { title: string; r: OpsRates }) => (
  <Card className="mb-4" testID="rates-now">
    <Text variant="headline" className="mb-3">{title}</Text>
    <Figures>{FIELDS.map((f) => <Figure key={f.key} label={f.label} value={formatUsd(r[f.key])} />)}</Figures>
  </Card>
);

function DriversTab({ board, onChange, onPeriod }: { board: PayBoard; onChange: () => Promise<void>; onPeriod: (start: string) => void }) {
  const [busy, setBusy] = useState<"payroll" | "days" | null>(null), [problem, setProblem] = useState<string | null>(null);
  const end = addDays(board.start, 13), over = end < board.today;
  const take = async (kind: "payroll" | "days") => { setBusy(kind); setProblem(await exportPayroll(board, kind)); setBusy(null); };
  const topUps = board.drivers.reduce((n, d) => n + d.topUpCents, 0);
  return (
    <>
      <Card elevated className="mb-4">
        <Text variant="headline">{daySpanLabel(board.start, end)}</Text>
        <Text variant="body" className="mt-1">{over ? "Final. Top-ups are in what each driver is owed." : `So far. It's final on ${dayLabel(addDays(end, 1))}.`}</Text>
        {board.drivers.length > 0 ? <View className="mt-4"><Figures>
          <Figure label="Pay, without tips" value={formatUsd(board.drivers.reduce((n, d) => n + d.earnedCents, 0))} />
          <Figure label="Top-ups" value={formatUsd(topUps)} testID="payroll-topups" />
          <Figure label="Tips" value={formatUsd(board.drivers.reduce((n, d) => n + d.tipCents, 0))} />
        </Figures></View> : null}
        {over || board.start > board.first ? <View className="flex-row flex-wrap mt-4" style={{ gap: 8 }}>
          {board.start > board.first ? <Button title="Earlier" variant="secondary" size="md" onPress={() => onPeriod(addDays(board.start, -14))} testID="payroll-earlier" /> : null}
          {over ? <Button title="Later" variant="secondary" size="md" onPress={() => onPeriod(addDays(board.start, 14))} testID="payroll-later" /> : null}
        </View> : null}
      </Card>
      {board.drivers.length === 0 ? <EmptyState testID="payroll-none" title="Nobody has driven in these 14 days" action={{ label: "Check again", onPress: () => void onChange() }} /> : (
        <>
          {board.drivers.map((d) => <DriverCard key={d.driverId} d={d} onChange={onChange} />)}
          <Button title="Payroll file" loading={busy === "payroll"} disabled={busy !== null} onPress={() => void take("payroll")} testID="payroll-export" />
          <Button title="Day by day file" variant="secondary" className="mt-3" loading={busy === "days"} disabled={busy !== null} onPress={() => void take("days")} testID="payroll-export-days" />
          {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
        </>
      )}
    </>
  );
}

function DriverCard({ d, onChange }: { d: DriverPeriod; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false), [fixing, setFixing] = useState<PayDay | null>(null);
  const s = sumDays(d.days), look = d.days.filter((x) => x.short).length;
  return (
    <Card className="mb-4" testID={`payroll-${d.driverId}`}>
      <Text variant="headline">{d.name}</Text>
      <Text variant="body" className="mt-1">{`${spell(d.minutes)} engaged, ${milesWord(d.miles)}`}</Text>
      <View className="mt-4"><Figures>
        <Figure label="Pay, without tips" value={formatUsd(d.earnedCents)} />
        <Figure label="Guaranteed" value={formatUsd(d.floorCents)} />
        <Figure label={d.closed ? "Top-up" : "Top-up so far"} value={formatUsd(d.topUpCents)} />
        <Figure label="Tips" value={formatUsd(s.tipCents)} />
      </Figures></View>
      {look > 0 ? <Text variant="body" className="mt-3" testID="payroll-look">{`${look === 1 ? "One day's" : `${look} days'`} miles need a look. The phone missed some of the drive.`}</Text> : null}
      <Button title={open ? "Hide the days" : "See each day"} variant="ghost" className="mt-2" onPress={() => { setOpen(!open); setFixing(null); }} testID="payroll-days" />
      {open ? <ListGroup>{d.days.map((x) => <ListRow key={x.day} title={dayLabel(x.day)} detail={`${spell(x.minutes)}, ${milesWord(x.miles)}${x.short ? ". Check the miles" : ""}`} value={formatUsd(x.laundryCents + x.storeCents + x.bundleCents + x.tripCents + x.milesCents)} onPress={() => setFixing(fixing?.day === x.day ? null : x)} hint="Correct the miles" testID={`payroll-day-${x.day}`} />)}</ListGroup> : null}
      {fixing ? <FixMiles key={fixing.day} d={d} day={fixing} onDone={async () => { setFixing(null); await onChange(); }} /> : null}
    </Card>
  );
}

function FixMiles({ d, day, onDone }: { d: DriverPeriod; day: PayDay; onDone: () => Promise<void> }) {
  const [miles, setMiles] = useState(""), [why, setWhy] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const n = /^\d{1,3}(\.\d)?$/.test(miles.trim()) ? Number(miles) : null;
  const save = async () => {
    if (n === null || busy) return;
    setBusy(true);
    const no = outcome(await fixMiles(d.driverId, day.day, n, why));
    setBusy(false);
    setProblem(no);
    if (!no) await onDone();
  };
  return (
    <View className="mt-4" testID="fix-miles">
      <Text variant="headline" className="mb-3">{`Correct ${dayLabel(day.day)}`}</Text>
      <Input label="Miles they really drove" value={miles} onChangeText={setMiles} keyboardType="decimal-pad" maxLength={5} placeholder={`More than ${milesWord(day.miles)}`} testID="fix-miles-number" />
      <Input label="Where the number came from" value={why} onChangeText={setWhy} placeholder="Odometer photo" maxLength={300} testID="fix-miles-why" />
      {problem ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="fix-miles-problem">{problem}</Text> : null}
      <Button title="Save the miles" disabled={n === null || why.trim().length < 3} loading={busy} onPress={() => void save()} testID="fix-miles-save" />
    </View>
  );
}
