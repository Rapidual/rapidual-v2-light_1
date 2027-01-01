import { useCallback, useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { dayLabel, momentLabel, shortDayLabel } from "@rapidual/shared";
import { Button, Card, ListGroup, ListRow, Text, useScrollEnd, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { fetchPay, payoutLink, refreshPayoutAccount, type Pay, type PayFunction, type PayKind, type Payout } from "@/staff/data/pay";
import { formatUsd } from "@/staff/lib/money";

type Icon = "shirt" | "bag-handle" | "add-circle" | "car" | "shield-checkmark" | "flash" | "heart" | "close-circle" | "pricetag" | "arrow-undo" | "checkmark-circle" | "time" | "alert-circle";
const KIND: Record<PayKind, { title: string; icon: Icon }> = {
  trip: { title: "Pick up now trip", icon: "flash" },
  tip: { title: "Tip", icon: "heart" },
  cancel_fee: { title: "Canceled pickup", icon: "close-circle" },
  laundry: { title: "Laundry stop", icon: "shirt" },
  store: { title: "Store stop", icon: "bag-handle" },
  bundle: { title: "Store on a laundry trip", icon: "add-circle" },
  miles: { title: "Miles", icon: "car" },
  top_up: { title: "Guarantee top-up", icon: "shield-checkmark" },
  sale: { title: "Order", icon: "pricetag" },
  refund: { title: "Refund", icon: "arrow-undo" },
};
const PAYOUT: Record<Payout["status"], string> = { sent: "Sent. Stripe moves it to your bank.", new: "On its way", failed: "Delayed. We try again every morning." };

/** The one sentence under the amount. It says when, or what has to happen first. */
export function whenPaid(pay: Pay): string {
  if (pay.owedCents < 0) return "It comes out of your next sales.";
  if (pay.mode === "off") return "Payouts aren't open yet. We're keeping track of what you've earned.";
  if (!pay.account?.ready) return "Set up your bank below so we can send your pay.";
  if (pay.dueCents > 0) return pay.dueCents === pay.owedCents ? "It goes out within a day." : `${formatUsd(pay.dueCents)} goes out within a day. The rest goes out ${dayLabel(pay.nextPayday)}.`;
  return pay.owedCents > 0 ? `It goes out ${dayLabel(pay.nextPayday)}.` : `Payday is every Monday. The next one is ${dayLabel(pay.nextPayday)}.`;
}

export interface PayCopy {
  /** Over the list of what they earned, what it says when it's empty, and a line under it. */
  heading: string; empty: string; footnote: string;
  /** What Stripe will ask for. */
  needs: string;
}

/** What a driver or a store has earned and been paid. The server works out every number. */
export function PayPage({ header, copy, source, stripe }: { header: ReactNode; copy: PayCopy; source: "my_pay" | "my_sales"; stripe: PayFunction }) {
  const scrollEnd = useScrollEnd();
  const { colors } = useTheme();
  const [pay, setPay] = useState<Pay | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => { setPay(await fetchPay(source)); }, [source]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const icon = (name: Icon) => <Ionicons name={name} size={22} color={colors.primary} />;

  return (
    <SafeAreaView testID="pay-screen" className="flex-1 bg-bg" edges={["top"]}>
      {header}
      {!pay ? (
        <LoadState status={pay === null ? "error" : "loading"} what="your pay" testID="pay" onRetry={() => { setPay(undefined); void load(); }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.ink} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
        >
          <Card elevated testID="pay-owed">
            <Text variant="subhead">{pay.owedCents < 0 ? "You owe" : "You're owed"}</Text>
            <Text variant="metric" className="mt-1" testID="pay-owed-amount">{formatUsd(Math.abs(pay.owedCents))}</Text>
            <Text variant="body" className="mt-2" testID="pay-when">{whenPaid(pay)}</Text>
            {pay.sendingCents > 0 ? <Text variant="body" className="mt-2" testID="pay-sending">{formatUsd(pay.sendingCents)} more is on its way.</Text> : null}
          </Card>

          {pay.mode === "off" ? null : <Bank pay={pay} needs={copy.needs} stripe={stripe} onBack={load} />}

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

          <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3">{copy.heading}</Text>
          {pay.entries.length > 0 ? (
            <ListGroup testID="pay-entries">
              {pay.entries.map((e) => (
                <ListRow key={e.id} title={KIND[e.kind].title} detail={`${momentLabel(e.at)}${e.paid ? " · Paid" : ""}`} value={formatUsd(e.cents)} icon={icon(KIND[e.kind].icon)} />
              ))}
            </ListGroup>
          ) : <Text variant="body" testID="pay-empty">{copy.empty}</Text>}
          <Text variant="footnote" className="mt-4">{copy.footnote}</Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

/** Where the money goes. All of it happens on Stripe's page. */
function Bank({ pay, needs, stripe, onBack }: { pay: Pay; needs: string; stripe: PayFunction; onBack: () => Promise<void> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = pay.account?.ready === true;
  const asks = pay.account?.needsInfo === true;
  const open = async () => {
    setBusy(true);
    setError(null);
    const link = await payoutLink(stripe);
    if ("url" in link) {
      try {
        await WebBrowser.openBrowserAsync(link.url);
      } catch {
        setError("Stripe's page didn't open. Try again.");
      }
      await refreshPayoutAccount(stripe);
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
          : `You'll need ${needs}.`}
      </Text>
      {ready ? null : <Text variant="subhead" className="mt-2">You enter those on Stripe's page. Rapidual never sees them.</Text>}
      {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="bank-error">{error}</Text> : null}
      <Button title={ready && !asks ? "Open my Stripe page" : "Continue to Stripe"} variant={ready && !asks ? "secondary" : "primary"} className="mt-4" loading={busy} testID="bank-open" onPress={() => void open()} />
    </Card>
  );
}
