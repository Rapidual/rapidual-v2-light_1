import { View } from "react-native";
import { shortDayLabel } from "@rapidual/shared";
import { Card, Text } from "@rapidual/ui";
import { PriceLine } from "@/components/OrderRows";
import { shownCode } from "@/lib/promo";
import { orderCents, type Order, type ReceiptLine } from "@/sameday/data";
import { money } from "@/sameday/parts";

/** What they really paid for a store order, less anything refunded. Null until the card was charged. */
export function storePaid(receipt: readonly ReceiptLine[]): number | null {
  const paid = receipt.filter((r) => r.kind === "payment" && r.status === "captured").reduce((n, r) => n + r.cents, 0);
  return paid === 0 ? null : paid;
}
export const storeRefunded = (receipt: readonly ReceiptLine[]): number => receipt.filter((r) => r.kind === "refund" && r.status === "succeeded").reduce((n, r) => n + r.cents, 0);

/** The store's own receipt, item by item, then delivery. */
export function StoreReceipt({ order: o, receipt, className = "" }: { order: Order; receipt: readonly ReceiptLine[]; className?: string }) {
  const paid = storePaid(receipt), refunded = storeRefunded(receipt), known = o.finalItemsCents !== null;
  return (
    <Card elevated className={className} testID={`receipt-store-${o.id}`}>
      <Text variant="heading">{o.stores.filter((s) => s.state === "confirmed" || !known).map((s) => s.name).join(" and ") || "Same-Day Stores"}</Text>
      <Text variant="caption" className="mt-0.5">{`Order #${o.id.slice(-4).toUpperCase()} · ${shortDayLabel(o.createdAt)}`}</Text>
      <View className="h-px bg-line my-3" />
      {!known ? <Text variant="body" testID="receipt-store-waiting">Not bought yet. The store&apos;s receipt shows here once it is.</Text> : (
        <>
          {o.lines.filter((l) => (l.bought ?? 0) > 0).map((l) => <PriceLine key={l.id} label={`${l.bought} × ${l.name}`} value={money(l.lineCents ?? l.priceCents * (l.bought ?? 0))} />)}
          <PriceLine label="Sales tax" value={money(o.finalTaxCents ?? 0)} />
          <PriceLine label={o.withLaundry ? "Delivery, with laundry" : "Delivery"} value={money(o.deliveryCents + o.deliveryOffCents)} />
          {o.code && o.deliveryOffCents > 0 ? <PriceLine label={`${shownCode(o.code)}, off delivery`} value={`−${money(o.deliveryOffCents)}`} /> : null}
          <View className="h-px bg-line my-2" />
          <PriceLine strong label={paid === null ? "Charge in progress" : "Charged"} value={money(paid ?? orderCents(o))} />
          {refunded > 0 ? <PriceLine label="Refunded" value={`−${money(refunded)}`} /> : null}
        </>
      )}
    </Card>
  );
}
