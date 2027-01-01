import { useState } from "react";
import { View } from "react-native";
import { Button, Input, Stepper, Text } from "@rapidual/ui";
import { Problem } from "@/partner/parts";
import { refundItems, type OpsOrder } from "./data";

/** At the receipt's own prices. The tax goes back with it, and so does delivery when nothing's left. */
export function RefundForm({ order, onBack, onDone }: { order: OpsOrder; onBack: () => void; onDone: (cents: number) => Promise<void> }) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = Object.entries(counts).filter(([, qty]) => qty > 0).map(([id, qty]) => ({ id, qty }));
  const send = async () => {
    setTried(true);
    if (items.length === 0 || note.trim().length < 2) return;
    setBusy(true);
    setError(null);
    const answer = await refundItems(order.id, items, note.trim());
    if ("cents" in answer) await onDone(answer.cents);
    else { setError(answer.problem); setBusy(false); }
  };
  return (
    <View className="mt-4 pt-4 border-t border-line" testID="refund-form">
      <Text variant="headline">What should come back?</Text>
      {order.stores.flatMap((s) => s.items).filter((i) => (i.bought ?? 0) > i.refunded).map((i) => (
        <View key={i.id} className="mt-3 items-start">
          <Text variant="body" className="mb-2">{i.name}</Text>
          <Stepper value={counts[i.id] ?? 0} min={0} max={(i.bought ?? 0) - i.refunded} onChange={(n) => setCounts((c) => ({ ...c, [i.id]: n }))} label={`How many of ${i.name}`} testID={`refund-${i.id}`} />
        </View>
      ))}
      {tried && items.length === 0 ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick at least one item</Text> : null}
      <Input className="mt-4" label="What happened?" value={note} onChangeText={setNote} maxLength={300} multiline error={tried && note.trim().length < 2 ? "Say what happened" : undefined} testID="refund-note" />
      <Problem message={error} testID="refund-error" />
      <Text variant="footnote" className="mb-3">The tax goes back too. So does delivery, if nothing is left.</Text>
      <Button title="Send the refund" loading={busy} onPress={() => void send()} testID="refund-send" />
      <Button title="Go back" variant="ghost" className="mt-2" disabled={busy} onPress={onBack} testID="refund-back" />
    </View>
  );
}
