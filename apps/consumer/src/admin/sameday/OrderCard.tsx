import { useState } from "react";
import { Linking, View } from "react-native";
import { clockLabel, shortDayLabel, whenLabel } from "@rapidual/shared";
import { Badge, Button, Card, ConfirmSheet, Text } from "@rapidual/ui";
import { PriceLine } from "@/components/OrderRows";
import { showPhone } from "@/lib/driverApplication";
import { outcome } from "@/lib/haptics";
import { resolveDelivery } from "@/partner/admin";
import { orderCode } from "@/partner/data";
import { Done, Problem } from "@/partner/parts";
import { Logo, Photo, money } from "@/sameday/parts";
import { cancelForThem, markReady, startOrder, type OpsItem, type OpsOrder, type OpsStore } from "./data";
import { BuyForm } from "./BuyForm";
import { RefundForm } from "./RefundForm";
import { SwapForm } from "./SwapForm";

const HANDOFF: Record<string, string> = { door: "Leave at the door", doorman: "Doorman or front desk", hand: "Hand it to them" };
const isNow = (o: OpsOrder) => o.state === "placed" && o.startedAt === null;
/** What it needs next, in a few words. */
export function badge(o: OpsOrder): { label: string; tone: "navy" | "danger" | "success" | "warning" } {
  if (o.state === "canceled") return { label: "Canceled", tone: "navy" };
  if (isNow(o)) return { label: "Buy this", tone: "warning" };
  if (o.state === "placed") return o.stores.some((s) => s.items.some((i) => i.offer === "asked")) ? { label: "Waiting on the customer", tone: "warning" } : { label: "Buying", tone: "navy" };
  if (o.payment === "held") return { label: o.failure ? "Charge failed" : "Charging the card", tone: o.failure ? "danger" : "navy" };
  if (o.stores.some((s) => s.state === "confirmed" && !s.ready)) return { label: "Waiting on the store", tone: "navy" };
  if (o.delivery === "problem") return { label: "Delivery problem", tone: "danger" };
  if (o.delivery === "delivered") return { label: "Delivered", tone: "success" };
  if (o.delivery === "closed") return { label: "Closed", tone: "navy" };
  return o.delivery === "on_the_way" ? { label: "On its way", tone: "navy" } : o.driver ? { label: "Driver assigned", tone: "navy" } : { label: "Needs a driver", tone: "warning" };
}

export function OrderCard({ order: o, onChange }: { order: OpsOrder; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canceling, setCanceling] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const act = async (key: string, what: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(key);
    const problem = outcome(await what());
    setError(problem);
    if (!problem) await onChange();
    setBusy(null);
  };
  const say = badge(o), started = o.state === "placed" && o.startedAt !== null;
  const left = o.payment === "captured" && o.stores.some((s) => s.items.some((i) => (i.bought ?? 0) > i.refunded));
  return (
    <Card className="mb-4" testID={`same-day-${o.id}`}>
      <Badge label={say.label} tone={say.tone} />
      {!o.liveMoney && o.state !== "canceled" ? (
        <View className="mt-3 rounded-2xl bg-danger p-4" accessible accessibilityRole="alert" testID="test-order">
          <Text variant="title2" style={{ color: "#FFFFFF" }}>TEST ORDER</Text>
          <Text variant="body" style={{ color: "#FFFFFF" }}>No real money is behind this. Don&apos;t buy anything.</Text>
        </View>
      ) : null}
      <Text variant="title2" className="mt-3">{orderCode(o.id)}</Text>
      <Text variant="body" className="mt-0.5">{[o.customer ?? "Deleted account", o.phone ? showPhone(o.phone.replace(/\D/g, "").slice(-10)) : null].filter(Boolean).join(", ")}</Text>
      <Text variant="body">{o.address}</Text>
      <Text variant="footnote" className="mt-1">{[`Ordered ${whenLabel(o.placedAt)}`, isNow(o) && o.startBy ? `Start by ${clockLabel(o.startBy)}` : null].filter(Boolean).join(" · ")}</Text>
      <Text variant="footnote">{[`Deliver ${shortDayLabel(o.deliverOn)}`, o.withLaundry ? "with their laundry" : null, o.driver ? `Driver: ${o.driver}` : null].filter(Boolean).join(" · ")}</Text>
      {o.gateCode || o.note || o.handoff ? <Text variant="footnote">{[HANDOFF[o.handoff ?? ""], o.gateCode ? `Gate code ${o.gateCode}` : null, o.note].filter(Boolean).join(" · ")}</Text> : null}

      {o.stores.map((s) => <StoreBlock key={s.id} order={o} store={s} open={started} busy={busy} onReady={() => void act(`ready-${s.id}`, () => markReady(o.id, s.id))} onChange={onChange} />)}

      <View className="mt-4 pt-3 border-t border-line">
        <PriceLine label="Held on their card" value={money(o.heldCents)} />
        {o.paidCents > 0 ? <PriceLine label="Charged" value={money(o.paidCents)} /> : null}
        {o.refundedCents > 0 ? <PriceLine label="Refunded" value={money(o.refundedCents)} /> : null}
      </View>
      <View className="mt-3"><Problem message={error} testID="same-day-error" /></View>
      {sent !== null ? <Done>{`${money(sent)} is going back to their card.`}</Done> : null}
      {isNow(o) ? <Button title="Start buying" loading={busy === "start"} onPress={() => void act("start", () => startOrder(o.id))} testID="ops-start" /> : null}
      {o.state === "placed" && o.stores.every((s) => s.state !== "confirmed") ? <Button title="Can't fill this. Cancel it" variant="ghost" className="mt-2" onPress={() => setCanceling({ busy: false, error: null })} testID="ops-cancel" /> : null}
      {o.delivery === "problem" ? (
        <View testID="ops-problem">
          <Text variant="body" className="mb-3">Call the customer. Then send it out again, or refund it and close it.</Text>
          <Button title="Send it out again" size="md" loading={busy === "again"} onPress={() => void act("again", () => resolveDelivery(o.id, true))} testID="ops-again" />
          <Button title="Close it" size="md" variant="secondary" className="mt-2" loading={busy === "close"} onPress={() => void act("close", () => resolveDelivery(o.id, false))} testID="ops-close" />
        </View>
      ) : null}
      {refunding ? <RefundForm order={o} onBack={() => setRefunding(false)} onDone={async (cents) => { setSent(cents); setRefunding(false); await onChange(); }} />
        : left ? <Button title="Refund something" variant="secondary" size="md" className="mt-2" onPress={() => { setSent(null); setRefunding(true); }} testID="ops-refund" /> : null}
      <ConfirmSheet testID="ops-cancel" open={canceling !== null} title="Cancel this order?" body="We'll tell the customer, and nothing is charged. If you already bought something, don't cancel. Log the receipt." confirmLabel="Cancel order" cancelLabel="Keep it" destructive busy={canceling?.busy ?? false} error={canceling?.error ?? null}
        onCancel={() => setCanceling(null)} onConfirm={() => { setCanceling({ busy: true, error: null }); void cancelForThem(o.id).then(async (problem) => { setCanceling(problem ? { busy: false, error: problem } : null); if (!problem) await onChange(); }); }} />
    </Card>
  );
}

const SAID: Record<string, string> = { asked: "Asked the customer", approved: "They said yes to a swap", skipped: "They skipped it. Don't buy it", expired: "No answer. Don't buy it" };
function StoreBlock({ order: o, store: s, open, busy, onReady, onChange }: { order: OpsOrder; store: OpsStore; open: boolean; busy: string | null; onReady: () => void; onChange: () => Promise<void> }) {
  const [swapping, setSwapping] = useState<string | null>(null);
  const waiting = open && s.state === "waiting";
  const line = (i: OpsItem) => (
    <View key={i.id} className="mt-3" testID={`ops-item-${i.id}`}>
      <View className="flex-row items-center" style={{ gap: 12 }}>
        <Photo url={i.image} size={56} radius={12} />
        <View className="flex-1">
          <Text variant="headline">{`${i.bought ?? i.qty} × ${i.name}`}</Text>
          <Text variant="footnote">{[i.detail, i.sku ? `SKU ${i.sku}` : null, money(i.lineCents ?? i.priceCents * i.qty)].filter(Boolean).join(" · ")}</Text>
          {i.replaces ? <Text variant="footnote">Swapped in</Text> : i.bought === 0 ? <Text variant="footnote">Not bought</Text> : i.offer ? <Text variant="footnote">{SAID[i.offer]}</Text> : null}
          {i.refunded > 0 ? <Text variant="footnote">{`${i.refunded} refunded`}</Text> : null}
        </View>
      </View>
      {waiting ? (
        <View className="flex-row flex-wrap mt-1" style={{ gap: 8 }}>
          {i.url ? <Button title="Open its page" size="md" variant="secondary" onPress={() => { Linking.openURL(i.url!).catch(() => undefined); }} testID={`ops-open-${i.id}`} /> : null}
          {!i.replaces && !i.offer ? <Button title="It's out" size="md" variant="ghost" onPress={() => setSwapping(swapping === i.id ? null : i.id)} testID={`ops-out-${i.id}`} /> : null}
        </View>
      ) : null}
      {swapping === i.id ? <SwapForm item={i} chainId={s.chainId} onDone={async () => { setSwapping(null); await onChange(); }} onBack={() => setSwapping(null)} /> : null}
    </View>
  );
  return (
    <View className="mt-4 pt-4 border-t border-line" testID={`ops-store-${s.id}`}>
      <Logo name={s.name} url={s.logo} width={92} height={48} radius={10} />
      <Text variant="footnote" className="mt-2">{`Pickup at ${s.branch}`}</Text>
      {s.items.map(line)}
      {waiting && swapping === null ? <BuyForm order={o} store={s} onDone={onChange} /> : null}
      {s.state === "confirmed" ? (
        <View className="mt-3">
          <Text variant="body">{`Pickup number ${s.pickupNumber ?? ""}, for ${s.pickupName ?? ""}`}</Text>
          {s.receiptCents !== null ? <Text variant="footnote">{`Receipt ${money(s.receiptCents)}`}</Text> : null}
          {s.ready ? <Text variant="footnote">Ready at the store</Text> : <Button title="It's ready for pickup" size="md" className="mt-3" loading={busy === `ready-${s.id}`} onPress={onReady} testID={`ops-ready-${s.id}`} />}
        </View>
      ) : s.state === "declined" ? <Text variant="body" className="mt-3">Nothing was bought here.</Text> : null}
    </View>
  );
}
