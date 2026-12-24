import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { dayLabel, momentLabel, shortDayLabel } from "@rapidual/shared";
import { Button, Card, ListGroup, ListRow, Text, useScrollEnd, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { EarningsHeader } from "@/staff/components/earnings/Chrome";
import { fetchPay, payoutLink, refreshPayoutAccount, type Pay, type PayKind, type Payout } from "@/staff/data/pay";
import { formatUsd } from "@/staff/lib/money";
import { useGoBack } from "@/hooks/useGoBack";

const KIND: Record<PayKind, { title: string; icon: "flash" | "heart" | "close-circle" }> = {
  trip: { title: "Pick up now trip", icon: "flash" },
  tip: { title: "Tip", icon: "heart" },
  cancel_fee: { title: "Canceled pickup", icon: "close-circle" },
};
const PAYOUT: Record<Payout["status"], string> = { sent: "Sent. Stripe moves it to your bank.", new: "On its way", failed: "Delayed. We try again every morning." };

/** The one sentence under the amount. It says when, or what has to happen first. */
export function whenPaid(pay: Pay): string {
  if (pay.mode === "off") return "Payouts aren't open yet. We're keeping track of what you've earned.";
  if (!pay.account?.ready) return "Set up your bank below so we can send your pay.";
  if (pay.dueCents > 0) return pay.dueCents === pay.owedCents ? "It goes out within a day." : `${formatUsd(pay.dueCents)} goes out within a day. The rest goes out ${dayLabel(pay.nextPayday)}.`;
  return pay.owedCents > 0 ? `It goes out ${dayLabel(pay.nextPayday)}.` : `Payday is every Monday. The next one is ${dayLabel(pay.nextPayday)}.`;
}

/** What a driver has earned and been paid. The server works out every number. */
export default function PayScreen() {
  const goBack = useGoBack("/(drive)/earnings");
  const scrollEnd = useScrollEnd();
  const { colors } = useTheme();
  const [pay, setPay] = useState<Pay | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => { setPay(await fetchPay()); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const icon = (name: "flash" | "heart" | "close-circle" | "checkmark-circle" | "time" | "alert-circle") => <Ionicons name={name} size={22} color={colors.primary} />;

  return (
    <SafeAreaView testID="pay-screen" className="flex-1 bg-bg" edges={["top"]}>
      <EarningsHeader title="Pay" onBack={goBack} />
      {!pay ? (
        <LoadState status={pay === null ? "error" : "loading"} what="your pay" testID="pay" onRetry={() => { setPay(undefined); void load(); }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.ink} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
        >
          <Card elevated testID="pay-owed">
            <Text variant="subhead">You're owed</Text>
            <Text variant="metric" className="mt-1" testID="pay-owed-amount">{formatUsd(pay.owedCents)}</Text>
            <Text variant="body" className="mt-2" testID="pay-when">{whenPaid(pay)}</Text>
            {pay.sendingCents > 0 ? <Text variant="body" className="mt-2" testID="pay-sending">{formatUsd(pay.sendingCents)} more is on its way.</Text> : null}
          </Card>

          {pay.mode === "off" ? null : <Bank pay={pay} onBack={load} />}

          {pay.payouts.length > 0 ? (
            <View className="mt-6" testID="pay-payouts">
              <Text variant="heading" accessibilityRole="header" className="mb-3">Paid to you</Text>
              <ListGroup>
                {pay.payouts.map((p) => (
                  <ListRow key={p.id} testID={`payout-${p.id}`} title={shortDayLabel(p.at)} detail={PAYOUT[p.status]} value={formatUsd(p.cents)} icon={icon(p.status === "sent" ? "checkmark-circle" : p.status === "failed" ? "alert-circle" : "time")} />
                ))}
              </ListGroup>
            </View>
          ) : null}

          <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3">What you've earned</Text>
          {pay.entries.length > 0 ? (
            <ListGroup testID="pay-entries">
              {pay.entries.map((e) => (
                <ListRow key={e.id} title={KIND[e.kind].title} detail={`${momentLabel(e.at)}${e.paid ? " · Paid" : ""}`} value={formatUsd(e.cents)} icon={icon(KIND[e.kind].icon)} />
              ))}
            </ListGroup>
          ) : <Text variant="body" testID="pay-empty">Trips and tips show here once they're finished and paid.</Text>}
          <Text variant="footnote" className="mt-4">Pay for scheduled routes isn't shown here. Ask Rapidual about that.</Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

/** Where the money goes. All of it happens on Stripe's page. */
function Bank({ pay, onBack }: { pay: Pay; onBack: () => Promise<void> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = pay.account?.ready === true;
  const asks = pay.account?.needsInfo === true;
  const open = async () => {
    setBusy(true);
    setError(null);
    const link = await payoutLink();
    if ("url" in link) {
      try {
        await WebBrowser.openBrowserAsync(link.url);
      } catch {
        setError("Stripe's page didn't open. Try again.");
      }
      await refreshPayoutAccount();
      await onBack();
    } else setError(link.message);
    setBusy(false);
  };
  return (
    <Card className="mt-4" testID={ready ? "bank-ready" : "bank-setup"}>
      <View className="flex-row items-center">
        <Ionicons name={ready ? "checkmark-circle" : "business-outline"} size={24} color={colors.primary} />
        <Text variant="heading" accessibilityRole="header" className="ml-3 flex-1">{ready ? "Your bank is set up" : pay.account ? "Finish setting up your bank" : "Set up your bank"}</Text>
      </View>
      <Text variant="body" className="mt-2">
        {ready
          ? asks ? "Stripe needs one more thing to keep paying you." : "Change your bank, or see deposits and tax forms, on your Stripe page."
          : "It takes about 5 minutes. You'll need your bank details and Social Security number."}
      </Text>
      {ready ? null : <Text variant="subhead" className="mt-2">You enter those on Stripe's page. Rapidual never sees them.</Text>}
      {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="bank-error">{error}</Text> : null}
      <Button title={ready && !asks ? "Open my Stripe page" : "Continue to Stripe"} variant={ready && !asks ? "secondary" : "primary"} className="mt-4" loading={busy} testID="bank-open" onPress={() => void open()} />
    </Card>
  );
}
