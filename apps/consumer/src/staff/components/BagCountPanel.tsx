import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Button, ConfirmSheet, Stepper, Text, Skeleton } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { fetchBagCountCase, resolveBagCount, type BagCountCase } from "@/staff/data/bagCountCase";
import { StaffPhoto } from "@/staff/components/StaffPhoto";
import { colors } from "@/staff/theme/tokens";
import { outcome } from "@/lib/haptics";

const bags = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
const money = (cents: number) => currency(cents / 100);

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row flex-wrap justify-between py-1.5" style={{ gap: 8 }}>
      <Text variant="body" className="text-ink-2">{label}</Text>
      <Text variant="body">{value}</Text>
    </View>
  );
}

/** Admin: everything known about one count, and the two answers. The customer hears either one. */
export function BagCountPanel({ claimId, customer, resolved, onDone }: { claimId: string; customer: string; resolved: boolean; onDone: () => void }) {
  const [found, setFound] = useState<BagCountCase | null | "failed">(null);
  const [right, setRight] = useState(1);
  const [ask, setAsk] = useState<"refund" | "keep" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFound(null);
    const read = await fetchBagCountCase(claimId);
    setFound(read ?? "failed");
    if (read) setRight(Math.max(1, Math.min(read.startedWith ?? read.claimedBags, read.countedBags - 1)));
  }, [claimId]);
  useEffect(() => { void load(); }, [load]);

  if (found === null) return <Skeleton rows={1} className="mt-4" label="Loading the count" testID="count-loading" />;
  if (found === "failed") return <Button title="The count didn't load. Try again" variant="secondary" size="md" className="mt-3" onPress={() => void load()} testID="count-retry" />;

  const c = found;
  // They were never charged for it, or WashHQ has fixed the count since.
  const fixed = c.countedBags <= c.claimedBags;
  const cents = c.choices.find((x) => x.bags === right)?.cents ?? 0;
  const send = async () => {
    setBusy(true);
    const failed = outcome(await resolveBagCount(claimId, ask === "refund" ? right : null));
    setBusy(false);
    setError(failed);
    if (failed) return void load();
    setAsk(null);
    onDone();
  };

  return (
    <View className="mt-3" testID={`count-case-${claimId}`}>
      <View className="rounded-2xl bg-surface-2 px-4 py-2">
        <Fact label={`${customer} says`} value={bags(c.claimedBags)} />
        <Fact label="WashHQ counted" value={bags(c.countedBags)} />
        <Fact label="Driver scanned" value={bags(c.scannedBags)} />
        {c.bookedBags !== null ? <Fact label="Booked" value={bags(c.bookedBags)} /> : null}
        {c.refundCents > 0 ? <Fact label="Refunded" value={money(c.refundCents)} /> : null}
      </View>
      {c.photos.map((path, i) => <StaffPhoto key={path} path={path} label={`See photo ${i + 1} of ${c.photos.length}`} alt="Photo of the bags" />)}

      {resolved ? (
        <Text variant="body" className="mt-3" testID="count-answer">{c.refundCents > 0 ? `Refunded ${money(c.refundCents)}. ${customer} was told.` : `The count stayed. ${customer} was told.`}</Text>
      ) : fixed ? (
        <>
          <Text variant="body" className="mt-3">The order already says {bags(c.countedBags)}, so there's nothing to refund.</Text>
          <Button title="Tell them it's right" size="md" className="mt-3" testID="count-keep" onPress={() => setAsk("keep")} />
        </>
      ) : !c.paid ? (
        <>
          <Text variant="body" className="mt-3" testID="count-unpaid">Their card hasn't been charged. If the count is wrong, count the order again in WashHQ and it charges the right amount.</Text>
          <Button title="The count was right" variant="secondary" size="md" className="mt-3" testID="count-keep" onPress={() => setAsk("keep")} />
        </>
      ) : (
        <>
          {c.failure ? <Text variant="body" className="mt-3 text-danger" accessibilityRole="alert" testID="count-failure">The refund didn't go through. {c.failure}</Text> : null}
          <Text variant="label" className="mt-4 mb-2 text-center">Bags they really sent</Text>
          {c.startedWith === null
            ? <Stepper testID="count-right" value={right} min={1} max={c.countedBags - 1} onChange={setRight} label="Bags they really sent" noun="bag" />
            : <Text variant="title" className="text-center">{right}</Text>}
          <Button title={c.startedWith === null ? `Refund ${money(cents)}` : `Finish the ${money(cents)} refund`} className="mt-4" testID="count-refund" disabled={cents <= 0} onPress={() => setAsk("refund")} />
          {c.startedWith === null ? <Button title="The count was right" variant="ghost" size="md" className="mt-1" testID="count-keep" onPress={() => setAsk("keep")} /> : null}
        </>
      )}

      <ConfirmSheet
        testID="count-confirm"
        open={ask !== null}
        title={ask === "refund" ? `Refund ${money(cents)}?` : "Keep the count?"}
        body={ask === "refund"
          ? `${customer} pays for ${bags(right)} instead of ${bags(c.countedBags)}. It goes back to the card they used, and they get a notification.`
          : `${customer} gets a notification that the count of ${bags(c.countedBags)} is right.`}
        confirmLabel={ask === "refund" ? `Refund ${money(cents)}` : "Keep it"}
        cancelLabel="Not yet"
        busy={busy}
        error={error}
        onConfirm={() => void send()}
        onCancel={() => { setAsk(null); setError(null); }}
      />
    </View>
  );
}
