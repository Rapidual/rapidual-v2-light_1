import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card, Button } from "@rapidual/ui";
import { currency, pickupQuote } from "@rapidual/utils";
import { useEffect, useState } from "react";
import { useRouter, useLocalSearchParams } from "expo-router";
import { colors } from "@/theme/tokens";
import { fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { receiptAttentionCopy } from "@/components/PaymentNeeded";

function Row({ label, value, strong, testID }: { label: string; value: string; strong?: boolean; testID?: string }) {
  return (
    <View testID={testID} className="flex-row justify-between py-1.5">
      <Text variant={strong ? "heading" : "label"} className={strong ? "" : ""}>{label}</Text>
      <Text variant={strong ? "heading" : "body"} className={strong ? "text-primary" : ""}>{value}</Text>
    </View>
  );
}

export default function Receipt() {
  const router = useRouter();
  const { id, bags, tipCents } = useLocalSearchParams<{ id: string; bags?: string; tipCents?: string }>();
  const n = Math.max(1, Number(bags ?? 3));
  const q = pickupQuote(n);
  const tip = Number(tipCents ?? 0);
  const tipAmount = Number.isInteger(tip) && tip > 0 ? tip / 100 : 0;
  const [unpaid, setUnpaid] = useState<UnpaidCharge | null>(null);
  useEffect(() => {
    if (!id) return;
    void fetchUnpaidCharge(String(id)).then(setUnpaid);
  }, [id]);
  const due = unpaid && unpaid.orderId === String(id) ? unpaid : null;

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Receipt</Text>
      </View>

      <Card elevated>
        <View className="flex-row items-center justify-between mb-3">
          <View>
            <Text variant="heading">Wash · Dry · Fold</Text>
            <Text variant="caption" className="mt-0.5">Order {String(id).toUpperCase()}</Text>
          </View>
          <View className="rounded-full bg-success/15 px-3 py-1"><Text className="text-success text-xs font-semibold">Delivered</Text></View>
        </View>
        <View className="h-px bg-navy-600 mb-2" />
        {q.breakdown.map((p, i) => (
          <Row key={i} label={`Bag ${i + 1}`} value={currency(p)} />
        ))}
        <View className="h-px bg-navy-600 my-2" />
        <Row testID="receipt-subtotal" label="Subtotal" value={currency(q.total)} />
        <Row label="Promo" value="—" />
        {tipAmount > 0 ? <Row testID="receipt-tip" label="Tip" value={currency(tipAmount)} /> : null}
        <View className="h-px bg-navy-600 my-2" />
        <Row testID="receipt-total" label={due ? "Payment due" : "Total paid"} value={currency(due ? due.amountCents / 100 : q.total + tipAmount)} strong />
      </Card>
      {due ? (
        <Text
          variant="body"
          className="mt-4"
          testID="receipt-payment-status"
          accessibilityLabel={due.kind === "authentication_required" ? "Verify your card" : "Payment needed"}
          style={{ color: "#17181C" }}
        >
          {receiptAttentionCopy(due)}
        </Text>
      ) : null}

      <Button testID="receipt-report" title="Report a problem" variant="ghost" className="mt-4" onPress={() => router.push(`/report/${id}`)} />
    </Screen>
  );
}
