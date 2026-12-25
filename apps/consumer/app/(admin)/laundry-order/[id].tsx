import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { dayLabel, momentLabel } from "@rapidual/shared";
import { BAG_CUSTODY_LABEL, STOP_EXCEPTION_LABEL } from "@rapidual/utils";
import type { BagCustody, StopException } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, Input, Screen, StatusChip, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { Choice, PriceLine } from "@/components/OrderRows";
import { useGoBack } from "@/hooks/useGoBack";
import { StaffPhoto } from "@/staff/components/StaffPhoto";
import { KINDS, kindOf } from "@/staff/route/kinds";
import { fetchOrder, newRefundId, orderNumber, refundOrder, type OrderDetail, type OrderRefund, type RefundReason } from "@/admin/data";
import { cents, issueOf, money, most, payment, REASONS, reasonOf, REFUND_STATUS, stageOf } from "@/admin/orderWords";
import { BackTitle, Call } from "@/admin/parts";
import { outcome } from "@/lib/haptics";

const STOP: Record<string, string> = { pending: "Not started", enroute: "Driver on the way", completed: "Done", exception: "Problem" };

/** Admin: one laundry order, start to finish, and sending money back. */
export default function LaundryOrder() {
  const goBack = useGoBack("/laundry-orders");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<OrderDetail | null | undefined>(undefined);
  const load = useCallback(async () => {
    const next = await fetchOrder(id);
    setOrder((was) => next ?? was ?? null);
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!order) return <Screen scroll><BackTitle title="Order" onBack={goBack} /><LoadState status={order === null ? "error" : "loading"} what="this order" testID="order" onRetry={() => { setOrder(undefined); void load(); }} /></Screen>;
  const o = order;
  const pay = payment({ counted: o.countedAt !== null, amountCents: o.amountCents, paid: o.paid, paymentStatus: o.paymentStatus });
  return (
    <Screen scroll>
      <BackTitle title={`Order ${orderNumber(o.id)}`} onBack={goBack} />
      <Card className="mb-4" testID="order-who">
        <StatusChip label={stageOf(o.stage)} tone="neutral" />
        <Text variant="title2" className="mt-2">{o.customer ?? "Deleted account"}</Text>
        {o.address ? <Text variant="body" className="mt-0.5">{o.address}</Text> : null}
        <Call who={o.customer ?? "the customer"} phone={o.phone} />
        <Text variant="footnote">Booked {momentLabel(o.createdAt)}{o.onDemand ? " · Pick up now" : ""}</Text>
        {o.notes ? <Text variant="body" className="mt-2">“{o.notes}”</Text> : null}
      </Card>

      {o.reports.length > 0 ? (
        <Card className="mb-4" testID="order-reports">
          <Text variant="headline" accessibilityRole="header">What they told us</Text>
          {o.reports.map((r) => (
            <View key={r.id} className="mt-3 pt-3 border-t border-line">
              <Text variant="body" className="text-ink">{issueOf(r.issue)}</Text>
              {r.details ? <Text variant="body" className="mt-0.5">{r.details}</Text> : null}
              <Text variant="footnote" className="mt-0.5">{[r.at ? momentLabel(r.at) : null, r.status === "resolved" ? "Resolved" : "Open"].filter(Boolean).join(" · ")}</Text>
            </View>
          ))}
          <Button title="Go to Reports" variant="secondary" size="md" className="mt-4" onPress={() => router.navigate("/reports")} />
        </Card>
      ) : null}

      <Money order={o} pay={pay} onChange={load} />

      <Card className="mb-4" testID="order-stops">
        <Text variant="headline" accessibilityRole="header">Stops</Text>
        {o.stops.map((s) => (
          <View key={s.id} className="mt-3 pt-3 border-t border-line">
            <Text variant="body" className="text-ink">{KINDS[kindOf(s.kind)].name}</Text>
            <Text variant="footnote" className={`mt-0.5 ${s.status === "exception" ? "text-danger" : ""}`}>{[s.doneAt ? momentLabel(s.doneAt) : s.date ? dayLabel(s.date) : null, STOP[s.status], s.exception ? STOP_EXCEPTION_LABEL[s.exception as StopException] ?? s.exception : null].filter(Boolean).join(" · ")}</Text>
            {s.exceptionNote ? <Text variant="body" className="mt-0.5">{s.exceptionNote}</Text> : null}
            <Text variant="footnote" className="mt-0.5">{s.driver ? `Driver: ${s.driver}` : "No driver yet"}</Text>
            {s.driver ? <Call who={s.driver} phone={s.driverPhone} /> : null}
            {s.photo ? <StaffPhoto path={s.photo} /> : null}
          </View>
        ))}
      </Card>

      {o.bagList.length > 0 ? (
        <Card className="mb-4" testID="order-bags">
          <Text variant="headline" accessibilityRole="header">Bags</Text>
          {o.bagsBooked !== null && o.countedAt && o.bags !== null && o.bagsBooked !== o.bags ? <Text variant="footnote" className="mt-1">Booked {o.bagsBooked}. WashHQ counted {o.bags}.</Text> : null}
          {o.bagList.map((b) => (
            <View key={b.tag} className="mt-3 pt-3 border-t border-line flex-row flex-wrap justify-between" style={{ columnGap: 12 }} accessible>
              <Text variant="body" className="text-ink">{b.tag}</Text>
              <Text variant="footnote">{[BAG_CUSTODY_LABEL[b.custody as BagCustody] ?? b.custody, b.at ? momentLabel(b.at) : null].filter(Boolean).join(" · ")}</Text>
            </View>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

function Money({ order: o, pay, onChange }: { order: OrderDetail; pay: { text: string; bad: boolean }; onChange: () => Promise<void> }) {
  const [refunding, setRefunding] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const back = o.refunds.filter((r) => r.status !== "failed").reduce((n, r) => n + r.cents, 0);
  return (
    <Card className="mb-4" testID="order-money">
      <Text variant="headline" accessibilityRole="header">Money</Text>
      <Text variant="body" className={`mt-1 mb-2 ${pay.bad ? "text-danger" : ""}`} testID="order-payment">{pay.text}</Text>
      {o.countedAt && o.amountCents !== null ? <PriceLine label={`${o.bags ?? "?"} ${o.bags === 1 ? "bag" : "bags"}${o.promoCode ? `, ${o.promoCode}` : ""}`} value={money(o.amountCents)} /> : null}
      {o.tipCents > 0 ? <PriceLine label={o.tipStatus === "charged" ? "Tip, all of it the driver's" : "Tip, still waiting"} value={money(o.tipCents)} /> : null}
      {back > 0 ? <PriceLine label="Refunded" value={`−${money(back)}`} /> : null}
      {o.refunds.map((r) => <Sent key={r.requestId ?? r.at} order={o} refund={r} onChange={onChange} />)}
      {sent !== null ? <Text variant="body" className="mt-3 text-primary" accessibilityRole="alert" testID="refund-done">{money(sent)} is going back to their card. We told them.</Text> : null}
      {refunding ? <Refund order={o} onCancel={() => setRefunding(false)} onDone={async (c) => { setSent(c); setRefunding(false); await onChange(); }} />
        : o.refundableCents > 0 ? <Button title="Send money back" variant="secondary" size="md" className="mt-4" testID="refund-start" onPress={() => { setSent(null); setRefunding(true); }} /> : null}
    </Card>
  );
}

function Sent({ order, refund: r, onChange }: { order: OrderDetail; refund: OrderRefund; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stuck = (r.status === "failed" || r.status === "new") && r.requestId !== null;
  const again = async () => {
    setBusy(true);
    setError(await refundOrder({ orderId: order.id, cents: r.cents, reason: r.reason, note: r.note ?? "", requestId: r.requestId! }));
    await onChange();
    setBusy(false);
  };
  return (
    <View className="mt-3 pt-3 border-t border-line" testID="order-refund">
      <Text variant="body" className="text-ink">{money(r.cents)}, {reasonOf(r.reason).toLowerCase()}</Text>
      {r.note ? <Text variant="body">{r.note}</Text> : null}
      <Text variant="footnote" className={r.status === "failed" ? "text-danger" : ""}>{[REFUND_STATUS[r.status], r.failure, r.by, r.at ? momentLabel(r.at) : null].filter(Boolean).join(" · ")}</Text>
      {error ? <Text variant="footnote" className="text-danger mt-1" accessibilityRole="alert">{error}</Text> : null}
      {stuck ? <Button title="Try it again" size="md" className="mt-3" loading={busy} onPress={() => void again()} testID="refund-again" /> : null}
    </View>
  );
}

function Refund({ order: o, onCancel, onDone }: { order: OrderDetail; onCancel: () => void; onDone: (cents: number) => Promise<void> }) {
  const [reason, setReason] = useState<RefundReason | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for this refund, however many times it takes to send. A different amount or reason is a different refund.
  const request = useRef(newRefundId());
  useEffect(() => { request.current = newRefundId(); }, [amount, reason]);
  const max = most(o, reason);
  const value = cents(amount);
  const bad = value === null || value < 1 ? "Enter an amount" : value > max ? `The most you can send is ${money(max)}` : null;
  const ready = reason !== null && !bad && note.trim().length >= 2;
  const send = async () => {
    if (!ready || value === null || !reason) return;
    setBusy(true);
    const problem = outcome(await refundOrder({ orderId: o.id, cents: value, reason, note: note.trim(), requestId: request.current }));
    setBusy(false);
    // Stays open on a problem. The same button sends the same refund again.
    setError(problem);
    if (problem) return;
    setAsking(false);
    await onDone(value);
  };
  return (
    <View className="mt-4 pt-4 border-t border-line" testID="refund-form">
      <Text variant="headline">Why?</Text>
      {REASONS.map((r) => <Choice key={r.id} on={reason === r.id} title={r.title} detail={"detail" in r ? r.detail : undefined} onPress={() => setReason(r.id)} testID={`reason-${r.id}`} />)}
      {tried && !reason ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick one</Text> : null}
      <Input className="mt-5" label={`How much? Up to ${money(max)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" error={tried && bad ? bad : undefined} testID="refund-amount" />
      <Button title={`All of it, ${money(max)}`} size="md" variant="secondary" className="mb-5" disabled={max < 1} onPress={() => setAmount((max / 100).toFixed(2))} testID="refund-all" />
      <Input label="What happened?" value={note} onChangeText={setNote} maxLength={300} multiline error={tried && note.trim().length < 2 ? "Say what happened" : undefined} testID="refund-note" />
      <Text variant="footnote" className="mb-3">Only the team sees this note. The driver keeps the tip.</Text>
      <Button title="Review" onPress={() => { setTried(true); setError(null); if (ready) setAsking(true); }} testID="refund-review" />
      <Button title="Never mind" variant="ghost" className="mt-2" onPress={onCancel} testID="refund-cancel" />
      <ConfirmSheet
        open={asking}
        error={error}
        testID="refund-confirm"
        title={value === null ? "" : `Send ${money(value)} back?`}
        body={`It goes to the card ${o.customer ?? "they"} paid with. It can't be taken back.`}
        confirmLabel="Send it"
        cancelLabel="Go back"
        busy={busy}
        onConfirm={() => void send()}
        onCancel={() => setAsking(false)}
      />
    </View>
  );
}
