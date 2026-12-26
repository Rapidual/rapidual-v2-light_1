import { useEffect, useState } from "react";
import { View } from "react-native";
import { Button, Card, Text } from "@rapidual/ui";
import { dayLabel } from "@rapidual/shared";
import { useGrowthFlag } from "./flag";
import { loadReorderDraft } from "./api";
import type { ReorderDraft, ServiceMode } from "../../../../../packages/growth/src/index.ts";

const usd = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

export function OneTapReorderCard({
  mode = "scheduled",
  onCheckout,
}: {
  mode?: ServiceMode;
  onCheckout?: (draft: ReorderDraft) => void;
}) {
  const on = useGrowthFlag();
  const [draft, setDraft] = useState<ReorderDraft | null>(null);
  const [empty, setEmpty] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!on) return;
    let current = true;
    setLoading(true);
    void loadReorderDraft(mode).then((result) => {
      if (!current) return;
      setLoading(false);
      if (!result) {
        setEmpty("Couldn't load your last order.");
        setDraft(null);
        return;
      }
      if (!result.ok) {
        setEmpty(result.message);
        setDraft(null);
        return;
      }
      setEmpty(null);
      setDraft(result.draft);
    });
    return () => { current = false; };
  }, [on, mode]);

  if (!on) return null;

  return (
    <Card elevated testID="one-tap-reorder">
      <Text variant="eyebrow">Repeat last laundry</Text>
      <Text variant="title2" accessibilityRole="header" className="mt-1">One tap to reorder</Text>
      {loading ? <Text variant="footnote" className="mt-3">Looking up your last delivery…</Text> : null}
      {!loading && empty ? <Text variant="body" className="mt-3" testID="reorder-empty">{empty}</Text> : null}
      {draft ? (
        <View className="mt-4">
          <Text variant="headline">{draft.bagCount} {draft.bagCount === 1 ? "bag" : "bags"} · {usd(draft.perBagCents)} a bag</Text>
          <Text variant="body" className="mt-1">{draft.address.line1}, {draft.address.city}</Text>
          <Text variant="footnote" className="mt-1">
            {draft.preferences.detergent.replace("_", " ")} · {draft.preferences.waterTemp} wash · {draft.preferences.fold.replace("_", " ")}
          </Text>
          <View className="flex-row items-center justify-between mt-4 rounded-2xl bg-surface-2 px-4 py-3">
            <Text variant="label">Ladder total</Text>
            <Text variant="headline">{usd(draft.subtotalCents)}</Text>
          </View>
          {draft.hours.returnDate ? (
            <Text variant="footnote" className="mt-2">Back {dayLabel(draft.hours.returnDate)}</Text>
          ) : null}
          {draft.hours.returnNote ? <Text variant="footnote" className="mt-1">{draft.hours.returnNote}</Text> : null}
          {!draft.checkoutReady && draft.hours.reason ? (
            <Text variant="footnote" className="mt-2" testID="reorder-hours">{draft.hours.reason}</Text>
          ) : null}
          <Button
            className="mt-4"
            title={draft.checkoutReady ? "Reorder now" : "Hours are closed"}
            disabled={!draft.checkoutReady}
            onPress={() => onCheckout?.(draft)}
            testID="reorder-checkout"
          />
        </View>
      ) : null}
    </Card>
  );
}
