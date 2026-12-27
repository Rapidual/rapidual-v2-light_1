import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { clockLabel, relativeDayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, StatusChip, Text, useTheme } from "@rapidual/ui";
import { clockOf } from "@/admin/room";
import { outcome } from "@/lib/haptics";
import { orderCode } from "@/partner/data";
import { Photo, StoreName, money } from "@/sameday/parts";
import { BuyForm } from "./BuyForm";
import type { OpsOrder } from "./data";
import { countdown, leftOut, markFound, offerAll, runsOf, startRun, type Board, type Leg, type Run, type Shelf } from "./runs";
import { SwapForm } from "./SwapForm";

/** When a run turns amber. The war room uses the same. */
const AMBER = 45;
const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`, many = (n: number) => `${n} ${n === 1 ? "order" : "orders"}`;

/** What to buy, one branch at a time, the most urgent first. Every order keeps its own checkout and its own receipt. */
export function RunBoard({ orders, board, onChange }: { orders: readonly OpsOrder[]; board: Board; onChange: () => Promise<void> }) {
  const runs = runsOf(orders, board), [open, setOpen] = useState<string | null>(null), [now, setNow] = useState(() => Date.now());
  useEffect(() => { const tick = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(tick); }, []);
  const at = now + board.skew;
  // A question that just ran out is a no. The server says so within a minute, so ask it again soon.
  const over = Object.values(board.asked).some((a) => a.answerBy <= at);
  useEffect(() => { if (!over) return; const again = setInterval(() => void onChange(), 10_000); return () => clearInterval(again); }, [over, onChange]);
  if (runs.length === 0) return <EmptyState testID="runs-none" title="Nothing to buy right now" action={{ label: "Check again", onPress: () => void onChange() }} />;
  const only = runs.length === 1 ? runs[0]!.key : open;
  return <View testID="runs">{runs.map((r) => <RunCard key={r.key} run={r} at={at} open={only === r.key} onOpen={() => setOpen(only === r.key ? null : r.key)} onChange={onChange} />)}</View>;
}

function Clock({ due, at, what, testID }: { due: number; at: number; what: string; testID: string }) {
  const { colors } = useTheme();
  const { risk, says } = clockOf({ due }, at, AMBER), color = risk === "late" ? colors.danger : risk === "soon" ? colors.accent : colors.ink3;
  return (
    <View className="flex-row items-center" testID={testID} accessible accessibilityLabel={`${risk === "late" ? "Late. " : risk === "soon" ? "Due soon. " : ""}${what}, ${says}`}>
      <Ionicons name={risk === "fine" ? "time-outline" : "alert-circle"} size={18} color={color} />
      <Text variant="headline" className={`ml-1.5 ${risk === "late" ? "text-danger" : ""}`} style={{ flexShrink: 1, fontVariant: ["tabular-nums"] }}>{`${what}, ${says}`}</Text>
    </View>
  );
}

function RunCard({ run, at, open, onOpen, onChange }: { run: Run; at: number; open: boolean; onOpen: () => void; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [buying, setBuying] = useState<string | null>(null);
  const first = run.legs.find((l) => l.due === run.due) ?? run.legs[0]!, started = run.legs.filter((l) => l.order.startedAt !== null);
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(outcome(leftOut(await startRun(run.toStart))));
    await onChange();
    setBusy(false);
  };
  const shelf = run.shelf.filter((s) => s.lines.some((l) => l.order.startedAt !== null));
  return (
    <Card className="mb-4" testID={`run-${run.store.id}`}>
      <Clock due={run.due} at={at} what={first.what === "start" ? "Start" : "At the door"} testID={`run-clock-${run.store.id}`} />
      {run.live ? null : <View className="mt-3 rounded-2xl border-2 border-danger p-4" accessible accessibilityRole="alert"><Text variant="title2" className="text-danger">TEST ORDERS</Text><Text variant="body">No real money is behind these. Don&apos;t buy anything.</Text></View>}
      <View className="mt-3"><StoreName name={run.store.name} url={run.store.logo} /></View>
      <Text variant="body" className="mt-1">{run.store.branch}</Text>
      <Text variant="footnote" className="mt-0.5">{`${many(run.legs.length)}, ${things(run.shelf.reduce((n, s) => n + s.qty, 0))}. At the door ${relativeDayLabel(run.day)} by ${clockLabel(new Date(run.by))}`}</Text>
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="run-problem">{problem}</Text> : null}
      {run.toStart.length > 0 ? <Button title={run.toStart.length === 1 ? "Start it" : `Start all ${run.toStart.length}`} size="md" className="mt-3" loading={busy} onPress={() => void start()} testID={`run-start-${run.store.id}`} /> : null}
      <Button title={open ? "Close" : "Open the list"} variant="secondary" size="md" className="mt-2" onPress={onOpen} testID={`run-open-${run.store.id}`} />
      {open ? (
        <>
          {started.length === 0 ? <Text variant="body" className="mt-4" testID="run-not-started">Start it, and the shelf list shows here.</Text> : (
            <>
              <Text variant="headline" accessibilityRole="header" className="mt-5">{`On the shelf, ${shelf.filter((s) => s.state === "found").length} of ${shelf.length} found`}</Text>
              {shelf.map((s) => <ShelfRow key={s.key} s={s} at={at} chainId={run.store.chainId} many={run.legs.length > 1} onChange={onChange} />)}
              <Text variant="headline" accessibilityRole="header" className="mt-6">Check out, one order at a time</Text>
              <Text variant="footnote" className="mt-0.5">Each customer pays their own receipt.</Text>
              {started.map((l) => <Checkout key={l.order.id} leg={l} at={at} open={buying === l.order.id || started.length === 1} onOpen={() => setBuying(buying === l.order.id ? null : l.order.id)} onChange={onChange} />)}
            </>
          )}
        </>
      ) : null}
    </Card>
  );
}

function ShelfRow({ s, at, chainId, many: several, onChange }: { s: Shelf; at: number; chainId: string; many: boolean; onChange: () => Promise<void> }) {
  const { colors } = useTheme();
  const [out, setOut] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const items = s.lines.filter((l) => l.order.startedAt !== null).map((l) => l.item.id), found = s.state === "found";
  const flip = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(outcome(await markFound(items, !found)));
    await onChange();
    setBusy(false);
  };
  // One they already said yes to a swap for can't be swapped again.
  const canAsk = s.lines.filter((l) => l.item.replaces === null && l.item.offer === null && l.order.startedAt !== null);
  return (
    <View className="mt-3 pt-3 border-t border-line" testID={`shelf-${s.key}`}>
      <View className="flex-row items-center" style={{ gap: 12 }}>
        <Photo url={s.image} size={56} radius={12} />
        <View className="flex-1">
          <Text variant="headline">{`${s.qty} × ${s.name}`}</Text>
          <Text variant="footnote">{[s.detail, s.sku ? `SKU ${s.sku}` : null, `${money(s.priceCents)} each`].filter(Boolean).join(" · ")}</Text>
          {several ? <Text variant="footnote">{s.lines.map((l) => `${l.item.qty} for ${orderCode(l.order.id)}`).join(", ")}</Text> : null}
        </View>
        {s.state === "asked" ? null : (
          <Pressable onPress={() => void flip()} disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: found, busy }} accessibilityLabel={`Found ${s.name}`} testID={`shelf-found-${s.key}`} style={{ width: 48, height: 48 }} className="items-center justify-center active:opacity-70">
            <Ionicons name={found ? "checkmark-circle" : "ellipse-outline"} size={32} color={found ? colors.primary : colors.ink3} />
          </Pressable>
        )}
      </View>
      {s.state === "asked" ? (
        <View className="flex-row items-center mt-2" testID={`shelf-asked-${s.key}`} accessible accessibilityLabel={s.answerBy === null ? "Asked the customer" : s.answerBy > at ? `Asked the customer. They have until ${clockLabel(new Date(s.answerBy))}` : "No answer. Leave it out."}>
          <Ionicons name="hourglass-outline" size={18} color={colors.accent} />
          <Text variant="body" className="ml-2 flex-1" style={{ fontVariant: ["tabular-nums"] }}>{s.answerBy === null ? "Asked the customer" : s.answerBy > at ? `Asked. ${countdown(s.answerBy, at)} left to answer` : "No answer. Leave it out."}</Text>
        </View>
      ) : null}
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert">{problem}</Text> : null}
      {out ? <SwapForm item={canAsk[0]?.item ?? s.lines[0]!.item} chainId={chainId} onBack={() => setOut(false)} onDone={async () => { setOut(false); await onChange(); }} send={async (instead, cents) => leftOut(await offerAll(canAsk.map((l) => l.item.id), instead, cents))} /> : (
        <View className="flex-row flex-wrap mt-1" style={{ gap: 8 }}>
          {s.url ? <Button title="Open its page" size="md" variant="secondary" onPress={() => { Linking.openURL(s.url!).catch(() => undefined); }} testID={`shelf-page-${s.key}`} /> : null}
          {canAsk.length > 0 && !found ? <Button title={canAsk.length > 1 ? `It's out. Ask all ${canAsk.length}` : "It's out"} size="md" variant="ghost" onPress={() => setOut(true)} testID={`shelf-out-${s.key}`} /> : null}
        </View>
      )}
    </View>
  );
}

function Checkout({ leg: { order: o, store: s, due, what }, at, open, onOpen, onChange }: { leg: Leg; at: number; open: boolean; onOpen: () => void; onChange: () => Promise<void> }) {
  const asked = o.stores.some((x) => x.items.some((i) => i.offer === "asked"));
  return (
    <View className="mt-4 pt-3 border-t border-line" testID={`checkout-${o.id}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2">{orderCode(o.id)}</Text>
        <StatusChip label={asked ? "Waiting on the customer" : s.clearedCents !== null ? "Buy it now" : "To check"} tone={asked ? "neutral" : s.clearedCents !== null ? "accent" : "primary"} />
      </View>
      <Clock due={due} at={at} what={what === "start" ? "Start" : "At the door"} testID={`checkout-clock-${o.id}`} />
      {open ? <BuyForm order={o} store={s} onDone={onChange} twice /> : <Button title={`Check out ${orderCode(o.id)}`} size="md" className="mt-3" onPress={onOpen} testID={`checkout-open-${o.id}`} />}
    </View>
  );
}
