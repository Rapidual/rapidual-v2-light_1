import { useState } from "react";
import { Linking, View } from "react-native";
import { useRouter } from "expo-router";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, EmptyState, Input, Text } from "@rapidual/ui";
import { refundOrder } from "@/admin/data";
import { checkStripe, handleMoney, releaseHold, resendStoreRefund, stripeLink, type MoneyKind, type MoneyProblem, type MoneyWatch } from "@/admin/moneyWatch";
import { money } from "@/admin/orderWords";
import { Call } from "@/admin/parts";
import { PriceLine } from "@/components/OrderRows";
import { outcome } from "@/lib/haptics";

const TITLE: Record<MoneyKind, string> = { hold_ending: "A card hold ends soon", hold_gone: "A hold ended before we charged it", hold_left: "We're holding money we don't need", charge: "Stripe charged a different amount", charge_unknown: "Stripe charged a card, and our record says it didn't", receipt: "The charge doesn't match the receipts", refund: "A refund didn't go through", refunded: "Refunds don't match Stripe" };
const DO: Record<MoneyKind, string> = {
  hold_ending: "Count the bags or finish the store run before then. After that, we can't charge it.",
  hold_gone: "This card can't be charged from that hold anymore. Call them, and ask them to pay another way.",
  hold_left: "The order is over. Let it go, and their bank gives the money back.",
  charge: "Look at it in Stripe. If they paid too much, send the difference back from the order.",
  charge_unknown: "Look at it in Stripe. If they shouldn't have paid, refund it there.",
  receipt: "Check the receipt photos and totals. If they paid too much, send the difference back.",
  refund: "Send it again. It can't be sent twice.",
  refunded: "Someone may have refunded this in Stripe. Check both, then say what you found.",
};
const SIDES: Partial<Record<MoneyKind, [string, string]>> = { charge: ["Our record", "Stripe"], charge_unknown: ["Our record", "Stripe"], receipt: ["Charged for items", "Receipts"], refunded: ["Our record", "Stripe"] };

export function MoneyTab({ watch, onChange }: { watch: MoneyWatch; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const check = async () => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await checkStripe());
    await onChange();
    setProblem(no);
    setBusy(false);
  };
  return (
    <View testID="money-tab">
      <Card className="mb-4">
        <PriceLine label="Holds on cards" value={String(watch.holds)} />
        <PriceLine label="Not checked with Stripe yet" value={String(watch.waiting)} />
        <Text variant="footnote" className="mt-1" testID="money-checked">{`${watch.checkedAt ? `Last checked ${momentLabel(watch.checkedAt)}` : "Never checked with Stripe"}${watch.checkedAt && !watch.live ? ". Test money." : "."}`}</Text>
        {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert" testID="money-problem">{problem}</Text> : null}
        <Button title="Check with Stripe now" variant="secondary" size="md" className="mt-3" loading={busy} onPress={() => void check()} testID="money-check" />
      </Card>
      {watch.problems.length > 0 ? watch.problems.map((p) => <Problem key={p.key} p={p} live={watch.live} onChange={onChange} />)
        : watch.checkedAt ? <EmptyState testID="money-clear" title="Everything matches" action={{ label: "Refresh", onPress: () => void onChange() }} />
        : <EmptyState testID="money-unknown" title="Nothing to compare yet" body="Check with Stripe first." action={{ label: "Refresh", onPress: () => void onChange() }} />}
    </View>
  );
}

function Problem({ p, live, onChange }: { p: MoneyProblem; live: boolean; onChange: () => Promise<void> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [asking, setAsking] = useState(false), [noting, setNoting] = useState(false), [note, setNote] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const tag = p.key.replace(":", "-");
  const run = async (act: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await act());
    setBusy(false);
    setAsking(false);
    setProblem(no);
    await onChange();
  };
  const sides = SIDES[p.kind], amount = p.ours === null ? null : money(p.ours), intent = p.intentId, store = p.shopOrderId !== null;
  // A bag count's refund is answered in Reports, with the count beside it.
  const again = p.kind !== "refund" ? null : store ? (p.failed && p.refundId ? () => resendStoreRefund(p.refundId!) : null)
    : p.requestId && p.orderId && p.ours !== null ? () => refundOrder({ orderId: p.orderId!, cents: p.ours!, reason: p.reason ?? "other", note: p.note ?? "", requestId: p.requestId! }) : null;
  const inReports = p.kind === "refund" && !store && !p.requestId;
  return (
    <Card className="mb-3" testID={`money-${tag}`}>
      <Text variant="headline" style={{ flexShrink: 1 }}>{p.kind === "refund" && !p.failed ? "A refund is taking too long" : TITLE[p.kind]}</Text>
      <Text variant="footnote" className="mt-0.5">{[p.name, p.code ? `${store ? "Store" : "Laundry"} ${p.code}` : null].filter(Boolean).join(", ")}</Text>
      {sides ? (
        <View className="mt-3">
          <PriceLine label={sides[0]} value={p.ours === null ? "Unknown" : money(p.ours)} />
          <PriceLine label={sides[1]} value={p.theirs === null ? "Unknown" : money(p.theirs)} />
        </View>
      ) : amount ? <Text variant="body" className="mt-2">{p.kind === "hold_ending" && p.dueAt ? `${amount}, until ${momentLabel(p.dueAt)}` : amount}</Text> : null}
      {p.detail ? <Text variant="body" className="mt-1">{`Stripe said: ${p.detail}`}</Text> : null}
      <Text variant="body" className="mt-2">{p.kind === "refund" && !again ? (inReports ? "Answer it in Reports." : "It's sent. Check it in Stripe.") : DO[p.kind]}</Text>
      {p.kind === "hold_gone" || p.kind === "hold_ending" ? <Call who={p.name} phone={p.phone} /> : null}
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert" testID={`money-said-${tag}`}>{problem}</Text> : null}
      {p.kind === "hold_left" && intent ? <Button title="Let the hold go" size="md" className="mt-3" loading={busy} onPress={() => setAsking(true)} testID={`money-release-${tag}`} /> : null}
      {again ? <Button title="Send it again" size="md" className="mt-3" loading={busy} onPress={() => setAsking(true)} testID={`money-again-${tag}`} /> : null}
      {inReports ? <Button title="Open Reports" size="md" className="mt-3" onPress={() => router.navigate("/reports")} testID={`money-reports-${tag}`} /> : null}
      {p.orderId ? <Button title="Open the order" variant="secondary" size="md" className="mt-2" onPress={() => router.push(`/laundry-order/${p.orderId}`)} testID={`money-order-${tag}`} /> : p.shopOrderId ? <Button title="Open store orders" variant="secondary" size="md" className="mt-2" onPress={() => router.push("/same-day")} testID={`money-order-${tag}`} /> : null}
      {intent ? <Button title="See it in Stripe" variant="secondary" size="md" className="mt-2" onPress={() => { Linking.openURL(stripeLink(intent, live)).catch(() => setProblem("Stripe didn't open. Try again.")); }} testID={`money-stripe-${tag}`} /> : null}
      {p.kind === "hold_ending" || p.kind === "hold_left" ? null : noting ? (
        <View className="mt-3">
          <Input label="What did you do?" value={note} onChangeText={setNote} maxLength={300} multiline testID={`money-note-${tag}`} />
          <Button title="It's handled" size="md" loading={busy} disabled={note.trim().length < 3} onPress={() => void run(() => handleMoney(p.key, note))} testID={`money-handled-${tag}`} />
          <Button title="Not yet" variant="ghost" size="md" className="mt-1" onPress={() => setNoting(false)} />
        </View>
      ) : <Button title="It's handled" variant="ghost" size="md" className="mt-1" onPress={() => setNoting(true)} testID={`money-handle-${tag}`} />}
      <ConfirmSheet open={asking} testID="money-confirm" title={p.kind === "hold_left" ? `Let go of ${amount ?? "this hold"}?` : `Send ${amount ?? "it"} again?`} body={p.kind === "hold_left" ? "We won't be able to charge it after." : "It goes to the same card. It can't be sent twice."} confirmLabel={p.kind === "hold_left" ? "Let it go" : "Send it"} cancelLabel="Go back" busy={busy} onCancel={() => setAsking(false)} onConfirm={() => { if (p.kind === "hold_left" && intent) void run(() => releaseHold(intent)); else if (again) void run(again); }} />
    </Card>
  );
}
