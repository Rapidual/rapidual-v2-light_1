import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { priceCents } from "@rapidual/shared";
import { Button, Input, Text, useTheme } from "@rapidual/ui";
import { outcome } from "@/lib/haptics";
import { Problem } from "@/partner/parts";
import { Photo, money } from "@/sameday/parts";
import { fetchItems, offerSwap, type AdminItem, type OpsItem } from "./data";

/** Pick what's close, set today's price, and ask. The customer sees both photos and taps yes or skip. */
export function SwapForm({ item, chainId, onDone, onBack, send }: { item: OpsItem; chainId: string; onDone: () => Promise<void>; onBack: () => void; /** Asks more than one customer. Without it, just this one. */ send?: (instead: string, cents: number) => Promise<string | null> }) {
  const { colors } = useTheme();
  const [items, setItems] = useState<AdminItem[] | null | undefined>(undefined);
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<AdminItem | null>(null);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let here = true; void fetchItems(chainId, true).then((found) => { if (here) setItems(found); }); return () => { here = false; }; }, [chainId]);
  const words = find.trim().toLowerCase();
  // The nearest in price first, since that's most likely to be close and to fit in the hold.
  const shown = (items ?? []).filter((i) => i.name !== item.name && (!words || `${i.name} ${i.detail ?? ""}`.toLowerCase().includes(words))).sort((a, b) => Math.abs(a.priceCents - item.priceCents) - Math.abs(b.priceCents - item.priceCents)).slice(0, 6);
  const ask = async () => {
    const cents = priceCents(price);
    if (!picked || cents === null) { setError("Check its price."); return; }
    setBusy(true);
    const problem = outcome(await (send ? send(picked.id, cents) : offerSwap(item.id, picked.id, cents, item.qty)));
    setError(problem);
    if (!problem) await onDone();
    setBusy(false);
  };
  return (
    <View className="mt-3 rounded-2xl bg-surface-2 p-4" testID="swap-form">
      <Text variant="headline">Offer something close</Text>
      <Input className="mt-3" label="Find it" value={find} onChangeText={setFind} autoCorrect={false} testID="swap-find" />
      {items === undefined ? <Text variant="body">Loading items</Text> : items === null ? <Text variant="body" accessibilityRole="alert">Items didn&apos;t load. Go back and try again.</Text> : shown.length === 0 ? <Text variant="body">Nothing like that is on sale here.</Text> : null}
      {shown.map((i) => (
        <Pressable key={i.id} onPress={() => { setPicked(i); setPrice((i.priceCents / 100).toFixed(2)); }} accessibilityRole="radio" accessibilityState={{ checked: picked?.id === i.id }} accessibilityLabel={`${i.name}, ${money(i.priceCents)}`} testID={`swap-pick-${i.sku}`} className="flex-row items-center rounded-xl px-2 py-2 mt-1" style={{ gap: 12, minHeight: 56, borderWidth: 2, borderColor: picked?.id === i.id ? colors.primary : "transparent" }}>
          <Photo url={i.image} size={44} radius={10} />
          <Text variant="body" className="flex-1">{i.name}</Text>
          <Text variant="body">{money(i.priceCents)}</Text>
        </Pressable>
      ))}
      {picked ? <Input className="mt-3" label="Its price today" value={price} onChangeText={setPrice} keyboardType="decimal-pad" testID="swap-price" /> : null}
      <Problem message={error} testID="swap-error" />
      <Button title="Ask the customer" className="mt-2" disabled={!picked} loading={busy} onPress={() => void ask()} testID="swap-ask" />
      <Button title="Go back" variant="ghost" className="mt-1" disabled={busy} onPress={onBack} testID="swap-back" />
    </View>
  );
}
