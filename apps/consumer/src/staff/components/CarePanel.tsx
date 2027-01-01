import { useCallback, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { dayLabel, momentLabel } from "@rapidual/shared";
import { Button, ConfirmSheet, Input, Skeleton, Text } from "@rapidual/ui";
import { cents, money } from "@/admin/orderWords";
import { PriceLine } from "@/components/OrderRows";
import { decline, fetchCase, payByHand, payToCard, type CareCase } from "@/data/care";
import { outcome } from "@/lib/haptics";

/** Admin: one ask, what the rules allow, and the answer. `ordinary` is what shows for a report that didn't ask for anything. */
export function CarePanel({ claimId, customer, resolved, onDone, ordinary }: { claimId: string; customer: string; resolved: boolean; onDone: () => void; ordinary: ReactNode }) {
  const router = useRouter();
  const [c, setC] = useState<CareCase | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [how, setHow] = useState("");
  const [why, setWhy] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setFailed(false);
    const next = await fetchCase(claimId);
    if (next === undefined) setFailed(true); else setC(next);
    return next;
  }, [claimId]);
  useEffect(() => { void load(); }, [load]);

  if (failed) return <Button title="This one didn't load. Try again" variant="secondary" size="md" className="mt-3" onPress={() => void load()} testID="care-retry" />;
  if (c === undefined) return <Skeleton rows={1} className="mt-4" label="Loading" testID="care-loading" />;
  if (c === null) return <>{ordinary}</>;

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const problem = outcome(await work());
    const next = await load();
    setBusy(false);
    setSure(false);
    if (problem) return setError(problem);
    setWhy(null);
    if (next && !next.open) onDone();
  };
  const started = c.decidedCents > 0 && (c.refund !== null || c.cardCents === 0);
  const total = c.wants === "refund" ? c.refund?.cents ?? c.cardCents : started ? c.decidedCents : cents(typed ?? String(c.askedCents / 100)) ?? 0;
  const toCard = c.refund?.cents ?? Math.min(total, c.cardCents);
  const rest = Math.max(0, total - toCard);
  const sent = c.refund !== null && !c.refund.failed && !c.refund.unsure;
  const tooMuch = c.wants === "damage" && !started && total > c.damageLeftCents;

  return (
    <View className="mt-3" testID={`care-case-${claimId}`}>
      <View className="rounded-2xl bg-surface-2 px-4 py-3">
        <Text variant="headline">{c.wants === "rewash" ? "Free rewash, booked" : c.wants === "refund" ? "Wants all of it back" : `Damaged: ${c.item}`}</Text>
        {c.rewashFor ? <PriceLine label="Pickup" value={dayLabel(c.rewashFor)} /> : null}
        {c.homeAt ? <PriceLine label="Came home" value={momentLabel(c.homeAt)} /> : null}
        {c.wants !== "rewash" ? <PriceLine label="Asked for" value={money(c.askedCents)} /> : null}
        {c.wants === "damage" ? <PriceLine label="Still covered on this order" value={money(c.damageLeftCents)} /> : null}
        {c.refund ? <PriceLine label={c.refund.failed ? "To their card, didn't go through" : c.refund.unsure ? "To their card, not confirmed" : "To their card"} value={money(c.refund.cents)} /> : null}
        {c.byHandCents > 0 ? <PriceLine label={`Paid by ${c.byHandHow ?? "hand"}`} value={money(c.byHandCents)} /> : null}
      </View>
      {c.answer ? <Text variant="body" className="mt-3">You said no: {c.answer}</Text> : null}
      <Button title="See the order" variant="ghost" size="md" className="mt-1" onPress={() => router.push(`/laundry-order/${c.orderId}`)} />

      {!c.open || resolved ? null : c.wants === "rewash" ? ordinary : (
        <>
          {c.refund?.failure ? <Text variant="body" className="mt-2 text-danger" accessibilityRole="alert">The refund didn't go through. {c.refund.failure}</Text> : null}
          {c.wants === "damage" && !started ? <Input className="mt-2" label="Pay them" value={typed ?? (c.askedCents / 100).toFixed(2)} onChangeText={setTyped} keyboardType="decimal-pad" maxLength={7} testID="care-amount" /> : null}
          {tooMuch ? <Text variant="footnote" className="mt-2 text-danger" accessibilityRole="alert">That's over the {money(c.damageLeftCents)} still covered.</Text> : null}
          {c.wants === "damage" && rest > 0 && !sent ? <Text variant="body" className="mt-3" testID="care-split">{toCard > 0 ? `${money(toCard)} can go back to their card. You'll need to pay the other ${money(rest)} another way.` : `They have nothing left on their card to refund. You'll need to pay ${money(rest)} another way.`}</Text> : null}
          {sent && rest > 0 || started && toCard === 0 ? (
            <View testID="care-by-hand">
              <Text variant="body" className="mt-3">Pay {customer} {money(rest)}, then say how. They'll get a notification.</Text>
              <Input className="mt-3" label="How did you pay it?" placeholder="Check" value={how} onChangeText={setHow} maxLength={80} testID="care-how" />
              <Button title={`I paid ${money(rest)}`} className="mt-3" loading={busy} disabled={how.trim().length < 2} onPress={() => void run(() => payByHand(c.id, how.trim()))} testID="care-paid" />
            </View>
          ) : (
            <Button title={toCard > 0 ? `Refund ${money(toCard)}` : `Agree to pay ${money(rest)}`} className="mt-3" disabled={total <= 0 || tooMuch || busy} onPress={() => setSure(true)} testID="care-pay" />
          )}
          {!c.refund || c.refund.failed ? (why === null
            ? <Button title="Say no" variant="ghost" size="md" className="mt-1" onPress={() => setWhy("")} testID="care-no" />
            : (
              <View className="mt-3">
                <Input label="Why? They'll read this." value={why} onChangeText={setWhy} multiline maxLength={300} testID="care-why" />
                <Button title="Send the answer" variant="secondary" className="mt-3" loading={busy} disabled={why.trim().length < 2} onPress={() => void run(() => decline(c.id, why.trim()))} testID="care-no-send" />
              </View>
            )) : null}
        </>
      )}
      {error && !sure ? <Text variant="body" className="mt-3 text-danger" accessibilityRole="alert" testID="care-error">{error}</Text> : null}
      <ConfirmSheet
        testID="care-confirm" open={sure} title={toCard > 0 ? `Refund ${money(toCard)}?` : `Pay ${money(rest)}?`}
        body={toCard > 0 ? `It goes back to the card ${customer} used, and they get a notification.${rest > 0 ? ` Then pay them the other ${money(rest)}.` : ""}` : `Nothing moves yet. Pay ${customer} yourself, then say how.`}
        confirmLabel={toCard > 0 ? `Refund ${money(toCard)}` : "Agree"} cancelLabel="Not yet" busy={busy} onConfirm={() => void run(() => payToCard(c, total))} onCancel={() => setSure(false)}
      />
    </View>
  );
}
