import { useOnReconnect } from "@/store/online";
import { shortDayLabel } from "@rapidual/shared";
import { useCallback, useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card, Button, EmptyState } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useColors } from "@/theme/tokens";
import { fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { fetchBagCountReport, fetchRefundedCents, type BagCountReport } from "@/data/bagCountReport";
import { fetchReceipt, type Receipt as ReceiptData, type ReceiptRead, type ReceiptState } from "@/data/receipt";
import { receiptAttentionCopy } from "@/components/PaymentNeeded";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";

const money = (cents: number) => currency(cents / 100);

const TOTAL_LABEL: Record<Exclude<ReceiptState, "not_counted">, string> = {
  paid: "Total charged",
  due: "Payment due",
  processing: "Charge in progress",
};

function Row({ label, value, strong, testID }: { label: string; value: string; strong?: boolean; testID?: string }) {
  return (
    <View testID={testID} className="flex-row flex-wrap justify-between py-1.5" style={{ columnGap: 12 }}>
      <Text variant={strong ? "heading" : "label"} style={{ flexShrink: 1 }}>{label}</Text>
      <Text variant={strong ? "heading" : "body"} className={strong ? "text-primary" : ""}>{value}</Text>
    </View>
  );
}

function Charged({ receipt, amountCents, report, refundedCents }: { receipt: ReceiptData; amountCents: number; report: BagCountReport | null | undefined; refundedCents: number }) {
  const { lines, bags, state, tipCents, fees } = receipt;
  // With a hold, part of it can be paid already. Only the rest is due.
  const paid = fees && state === "due" ? fees.takenCents : 0;
  if (state === "not_counted") return null;
  return (
    <>
      {lines ? <Row testID="receipt-bags" label={`${bags} bag${bags === 1 ? "" : "s"} × ${money(lines.tierCents)}`} value={money(lines.subtotalCents)} /> : null}
      {lines?.promoCode ? <Row testID="receipt-promo" label={/^CR\d/.test(lines.promoCode) ? "Your credit" : `Promo ${lines.promoCode}`} value={`−${money(lines.discountCents)}`} /> : null}
      {fees ? <Row testID="receipt-trip" label="Driver trips" value={money(fees.tripCents)} /> : null}
      {fees && fees.nightCents > 0 ? <Row testID="receipt-night" label="Night fee" value={money(fees.nightCents)} /> : null}
      {paid > 0 ? <Row testID="receipt-taken" label="Already paid" value={`−${money(paid)}`} /> : null}
      {tipCents > 0 ? (
        <>
          <Row testID="receipt-laundry" label="Laundry" value={money(amountCents)} />
          <Row testID="receipt-tip" label="Driver tip" value={money(tipCents)} />
        </>
      ) : null}
      <View className="h-px bg-navy-600 my-2" />
      <Row testID="receipt-total" label={TOTAL_LABEL[state]} value={money(amountCents - paid + (state === "paid" ? tipCents : 0))} strong />
      {report && report.refundCents > 0 ? <Row testID="receipt-refund" label={`Refunded, you sent ${report.toBags ?? report.claimedBags}`} value={`−${money(report.refundCents)}`} /> : null}
      {refundedCents > 0 ? <Row testID="receipt-refunded" label="Refunded" value={`−${money(refundedCents)}`} /> : null}
    </>
  );
}

/** Every number is read from the order. Nothing is priced on the phone. */
export default function Receipt() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/activity");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderId = typeof id === "string" ? id : "";
  const [read, setRead] = useState<ReceiptRead | null>(null);
  const [report, setReport] = useState<BagCountReport | null | undefined>(undefined);
  const [refunded, setRefunded] = useState(0);
  const [due, setDue] = useState<UnpaidCharge | null>(null);

  const load = useCallback(() => {
    setRead(null);
    void fetchReceipt(orderId).then(setRead);
    void fetchBagCountReport(orderId).then(setReport);
    void fetchRefundedCents(orderId).then(setRefunded);
    void fetchUnpaidCharge(orderId).then((charge) => setDue(charge?.orderId === orderId ? charge : null));
  }, [orderId]);
  useEffect(load, [load]);
  useOnReconnect(load);

  const receipt = read?.status === "ready" ? read.receipt : null;
  // The bag count refund has its own line, with why. This is anything else.
  const otherRefund = Math.max(0, refunded - (report?.refundCents ?? 0));

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Receipt</Text>
      </View>

      {read === null || read.status === "error" ? (
        <LoadState status={read === null ? "loading" : "error"} what="your receipt" testID="receipt" onRetry={load} />
      ) : null}
      {read?.status === "missing" ? (
        <EmptyState
          testID="receipt-missing"
          icon={<Ionicons name="receipt-outline" size={32} color={colors.ink3} />}
          title="This order isn't on your account."
          body="It may belong to a different sign-in."
          action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity"), testID: "receipt-orders" }}
        />
      ) : null}

      {receipt ? (
        <Card elevated>
          <Text variant="heading">{receipt.state === "paid" && receipt.amountCents === 0 ? "Free rewash" : "Wash · Dry · Fold"}</Text>
          <Text variant="caption" className="mt-0.5">
            Order #{receipt.orderId.slice(-4).toUpperCase()}
            {receipt.countedAt ? ` · counted ${shortDayLabel(receipt.countedAt)}` : ""}
          </Text>
          <View className="h-px bg-navy-600 my-3" />
          {receipt.amountCents === null ? (
            <View testID="receipt-not-counted">
              <Text variant="heading" className="text-base">Not charged yet</Text>
              <Text variant="caption" className="mt-1">You're charged after WashHQ counts your bags.</Text>
            </View>
          ) : (
            <Charged receipt={receipt} amountCents={receipt.amountCents} report={report} refundedCents={otherRefund} />
          )}
        </Card>
      ) : null}

      {due ? (
        <Text
          variant="body"
          className="mt-4"
          testID="receipt-payment-status"
          accessibilityLabel={due.kind === "authentication_required" ? "Verify your card" : "Payment needed"}
          style={{ color: colors.ink }}
        >
          {receiptAttentionCopy(due)}
        </Text>
      ) : null}

      {otherRefund > 0 && !(report && report.refundCents > 0) ? <Text variant="body" className="mt-4" testID="receipt-refund-when">Banks usually take 5 to 10 business days to show a refund.</Text> : null}
      {report ? (
        <Text variant="body" className="mt-4" testID="receipt-count-report">
          {!report.answered
            ? `You told us you sent ${report.claimedBags}. We're checking, and we'll let you know.`
            : report.refundCents > 0
              ? "Banks usually take 5 to 10 business days to show a refund."
              : "We checked, and this count is right. Call us if it still looks wrong."}
        </Text>
      ) : null}
      {receipt && report === null && receipt.countedAt && receipt.bags > 1 ? (
        <Button testID="receipt-count-wrong" title="Is the bag count wrong?" variant="secondary" className="mt-4" onPress={() => router.push(`/report/${orderId}?issue=bag_count`)} />
      ) : null}
      {receipt ? <Button testID="receipt-report" title="Report a problem" variant="ghost" className="mt-4" onPress={() => router.push(`/report/${orderId}`)} /> : null}
    </Screen>
  );
}
