import { useState } from "react";
import { View } from "react-native";
import { priceCents } from "@rapidual/shared";
import { Button, Input, Stepper, Text } from "@rapidual/ui";
import { PriceLine } from "@/components/OrderRows";
import { outcome } from "@/lib/haptics";
import { Done, Problem } from "@/partner/parts";
import { money } from "@/sameday/parts";
import { capturePhoto } from "@/staff/lib/photos";
import { clearTotal, logReceipt, type OpsItem, type OpsOrder, type OpsStore } from "./data";
import { pickImages, uploadReceipt } from "./images";
import { variance } from "./runs";

/** What to buy: everything they want, less what's out, plus the swaps they said yes to. */
export const toBuy = (s: Pick<OpsStore, "items">): OpsItem[] => s.items.filter((i) => i.replaces !== null || i.offer === null);

/** Check the store's total against the hold, buy it, then copy the receipt. In that order, and the database holds us to it. */
export function BuyForm({ order: o, store: s, onDone, twice = false }: { order: OpsOrder; store: OpsStore; onDone: () => Promise<void>; /** Photo first, and the total typed off the paper, so a slip in one price shows before the card is charged. */ twice?: boolean }) {
  const [total, setTotal] = useState("");
  const [busy, setBusy] = useState<"check" | "log" | "none" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Record<string, { qty: number; cents: string }>>({});
  const [tax, setTax] = useState("");
  const [number, setNumber] = useState("");
  const [name, setName] = useState("Rapidual");
  const [receipt, setReceipt] = useState<string | null>(null), [paper, setPaper] = useState("");
  const buying = toBuy(s), asked = s.items.some((i) => i.offer === "asked");
  if (asked) return <Text variant="body" className="mt-4" testID="ops-waiting">Wait for their answer before you buy anything here.</Text>;
  const cleared = s.clearedCents !== null;
  const of = (i: OpsItem) => lines[i.id] ?? { qty: i.qty, cents: ((i.priceCents * i.qty) / 100).toFixed(2) };
  const bought = buying.map((i) => ({ id: i.id, qty: of(i).qty, cents: priceCents(of(i).cents) })).filter((l) => l.qty > 0);
  const taxCents = priceCents(tax), sum = bought.every((l) => l.cents !== null) && taxCents !== null ? bought.reduce((n, l) => n + (l.cents ?? 0), 0) + taxCents : null;

  const off = twice ? variance(priceCents(paper), sum, s.clearedCents) : null;
  const check = async () => {
    const cents = priceCents(total);
    if (cents === null) { setError("Enter the total from the store's checkout, tax included."); return; }
    setBusy("check");
    const problem = outcome(await clearTotal(o.id, s.id, cents));
    setError(problem);
    if (!problem) await onDone();
    setBusy(null);
  };
  const log = async (none: boolean) => {
    if (!none && (sum === null || taxCents === null)) { setError("Copy each price and the tax from the receipt."); return; }
    if (!none && twice && !receipt) { setError("Add a picture of the receipt first."); return; }
    if (!none && twice && !off?.ok) { setError(off?.says ?? "Type the total printed on the receipt."); return; }
    setBusy(none ? "none" : "log");
    setError(null);
    let path: string | null = null;
    if (receipt && !none) {
      const up = await uploadReceipt(o.id, receipt);
      if ("problem" in up) { setError(up.problem); setBusy(null); return; }
      path = up.path;
    }
    const problem = outcome(await logReceipt(o.id, s.id, none ? { lines: [], taxCents: 0, totalCents: 0, number: "", name: "", path: null } : { lines: bought.map((l) => ({ id: l.id, qty: l.qty, cents: l.cents ?? 0 })), taxCents: taxCents ?? 0, totalCents: sum ?? 0, number: number.trim(), name: name.trim(), path }));
    setError(problem);
    if (!problem) await onDone();
    setBusy(null);
  };
  if (buying.length === 0) {
    return (
      <View className="mt-4">
        <Problem message={error} testID="ops-buy-error" />
        <Text variant="body" className="mb-3">There&apos;s nothing left to buy here.</Text>
        <Button title="Finish this store" loading={busy === "none"} onPress={() => void log(true)} testID="ops-none" />
      </View>
    );
  }
  const picture = <Button title={receipt ? "Receipt added" : twice ? "Choose a file" : "Add a picture of the receipt"} variant="secondary" size="md" onPress={() => void pickImages(false).then((p) => { if (p?.[0]) setReceipt(p[0].uri); })} testID="ops-receipt" />;
  return (
    <View className="mt-5" testID="ops-buy">
      {!cleared ? (
        <>
          <Text variant="headline">1. Check the total</Text>
          <Text variant="body" className="mt-1 mb-3">{`Add these to the store's cart for pickup at this branch. Stop at checkout. The most you can spend here is ${money(s.roomCents ?? 0)}.`}</Text>
          <Input label="Store's total, tax included" value={total} onChangeText={setTotal} keyboardType="decimal-pad" placeholder="0.00" testID="ops-total" />
          <Problem message={error} testID="ops-buy-error" />
          <Button title="Check it" loading={busy === "check"} onPress={() => void check()} testID="ops-check" />
        </>
      ) : (
        <>
          <Done>{`${money(s.clearedCents ?? 0)} fits. Buy it now, then copy the receipt here.`}</Done>
          <Text variant="headline" className="mt-2">2. Copy the receipt</Text>
          {twice ? <View className="flex-row flex-wrap mt-3" style={{ gap: 8 }}><Button title={receipt ? "Take it again" : "Take a photo of it"} size="md" variant={receipt ? "secondary" : "primary"} onPress={() => void capturePhoto().then((uri) => { if (uri) setReceipt(uri); })} testID="ops-camera" />{picture}</View> : null}
          {buying.map((i) => (
            <View key={i.id} className="mt-3 pt-3 border-t border-line">
              <Text variant="body" className="mb-2">{i.name}</Text>
              <View className="items-start mb-3"><Stepper value={of(i).qty} min={0} max={i.qty} onChange={(qty) => setLines((l) => ({ ...l, [i.id]: { qty, cents: ((i.priceCents * qty) / 100).toFixed(2) } }))} label={`How many of ${i.name}`} testID={`ops-qty-${i.id}`} /></View>
              {of(i).qty > 0 ? <Input label="Price on the receipt, all of them" value={of(i).cents} onChangeText={(cents) => setLines((l) => ({ ...l, [i.id]: { qty: of(i).qty, cents } }))} keyboardType="decimal-pad" testID={`ops-price-${i.id}`} /> : null}
            </View>
          ))}
          <Input className="mt-3" label="Tax" value={tax} onChangeText={setTax} keyboardType="decimal-pad" placeholder="0.00" testID="ops-tax" />
          <Input label="Pickup number" value={number} onChangeText={setNumber} autoCapitalize="characters" autoCorrect={false} maxLength={40} testID="ops-number" />
          <Input label="Name on the pickup" value={name} onChangeText={setName} maxLength={60} testID="ops-name" />
          {twice ? null : picture}
          <View className="mt-4"><PriceLine strong label="Receipt total" value={sum === null ? "–" : money(sum)} /><PriceLine label="Customer pays, with delivery" value={sum === null ? "–" : money(sum + o.deliveryCents)} /></View>
          {twice ? (
            <View className="mt-4">
              <Input label="Total printed on the receipt" value={paper} onChangeText={setPaper} keyboardType="decimal-pad" placeholder="0.00" testID="ops-paper" />
              {off ? <Text variant="body" className={`-mt-2 mb-2 ${off.ok ? "" : "text-danger"}`} accessibilityLiveRegion="polite" testID="ops-variance">{off.says}</Text> : null}
            </View>
          ) : null}
          <View className="mt-3"><Problem message={error} testID="ops-buy-error" /></View>
          <Button title={o.stores.length > 1 ? "Save this receipt" : "Save it and charge the card"} loading={busy === "log"} onPress={() => void log(false)} testID="ops-log" />
        </>
      )}
      <Button title="They have none of it" variant="ghost" className="mt-2" loading={busy === "none"} onPress={() => void log(true)} testID="ops-none" />
    </View>
  );
}
