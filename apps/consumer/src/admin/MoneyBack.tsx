import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Button, ConfirmSheet, Input, Text } from "@rapidual/ui";
import { newRefundId } from "@/admin/data";
import { cents, money } from "@/admin/orderWords";
import { Choice } from "@/components/OrderRows";
import { outcome } from "@/lib/haptics";

export interface Sending { cents: number; reason: string; note: string; requestId: string }
/** A reason, an amount up to what's left, a note, and a last look. The server checks all of it again. */
export function MoneyBack<R extends string>({ reasons, max, who, foot, send, onCancel, onDone }: {
  reasons: readonly { id: R; title: string; detail?: string }[];
  /** The most that reason can give back, in cents. */
  max: (reason: R | null) => number;
  who: string | null; foot: string;
  /** Null when it went. Otherwise, what to say. */
  send: (r: Sending) => Promise<string | null>;
  onCancel: () => void; onDone: (cents: number) => Promise<void>;
}) {
  const [reason, setReason] = useState<R | null>(null);
  const [amount, setAmount] = useState(""), [note, setNote] = useState("");
  const [tried, setTried] = useState(false), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for this refund, however many times it takes to send. A different amount or reason is a different refund.
  const request = useRef(newRefundId());
  useEffect(() => { request.current = newRefundId(); }, [amount, reason]);
  const most = max(reason), value = cents(amount);
  const bad = value === null || value < 1 ? "Enter an amount" : value > most ? `The most you can send is ${money(most)}` : null;
  const ready = reason !== null && !bad && note.trim().length >= 2;
  const go = async () => {
    if (!ready || value === null || !reason) return;
    setBusy(true);
    const problem = outcome(await send({ cents: value, reason, note: note.trim(), requestId: request.current }));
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
      {reasons.map((r) => <Choice key={r.id} on={reason === r.id} title={r.title} detail={r.detail} onPress={() => setReason(r.id)} testID={`reason-${r.id}`} />)}
      {tried && !reason ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick one</Text> : null}
      <Input className="mt-5" label={`How much? Up to ${money(most)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" error={tried && bad ? bad : undefined} testID="refund-amount" />
      <Button title={`All of it, ${money(most)}`} size="md" variant="secondary" className="mb-5" disabled={most < 1} onPress={() => setAmount((most / 100).toFixed(2))} testID="refund-all" />
      <Input label="What happened?" value={note} onChangeText={setNote} maxLength={300} multiline error={tried && note.trim().length < 2 ? "Say what happened" : undefined} testID="refund-note" />
      <Text variant="footnote" className="mb-3">{foot}</Text>
      <Button title="Review" onPress={() => { setTried(true); setError(null); if (ready) setAsking(true); }} testID="refund-review" />
      <Button title="Never mind" variant="ghost" className="mt-2" onPress={onCancel} testID="refund-cancel" />
      <ConfirmSheet open={asking} error={error} testID="refund-confirm" title={value === null ? "" : `Send ${money(value)} back?`} body={`It goes to the card ${who ?? "they"} paid with. It can't be taken back.`} confirmLabel="Send it" cancelLabel="Go back" busy={busy} onConfirm={() => void go()} onCancel={() => setAsking(false)} />
    </View>
  );
}
