import { useCallback, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { pacificDate, yearDayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, ListGroup, ListRow, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { callSupport } from "@/components/SupportCall";
import { useGoBack } from "@/hooks/useGoBack";
import { daysUntil, type RenewalKind } from "@/lib/driverApplication";
import { Header } from "@/sameday/parts";
import { fetchPapers, type Papers } from "@/staff/data/benefits";

const PAY = { ready: "Set up. Your pay goes to your bank", needs_info: "Stripe needs something from you", none: "Not set up yet", off: null } as const;

/** A driver's license, insurance, and payouts: what's good, what ends soon, and what stops them. */
export default function PapersScreen() {
  const goBack = useGoBack("/(drive)/drive-account");
  const router = useRouter();
  const { colors } = useTheme();
  const [got, setGot] = useState<Papers | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchPapers(); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Your documents" onBack={goBack} />
      {got === "old" ? <EmptyState testID="papers-old" title="This isn't open yet" action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="your documents" testID="papers" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  const today = pacificDate();
  const row = (kind: RenewalKind, title: string) => {
    const end = got[kind], left = end ? daysUntil(end, today) : null, bad = left === null ? got.gate : left < 0, soon = left !== null && left <= 30;
    const detail = got.waiting.includes(kind) ? "You sent a new one. We're checking it." : end === null || left === null ? "We haven't checked it yet" : left < 0 ? `Ended ${yearDayLabel(end)}` : left === 0 ? "Ends today" : soon ? `Ends ${yearDayLabel(end)}, in ${left} ${left === 1 ? "day" : "days"}` : `Good until ${yearDayLabel(end)}`;
    return <ListRow key={kind} testID={`papers-${kind}`} title={title} detail={detail} icon={<Ionicons name={bad ? "alert-circle" : soon ? "time" : end ? "checkmark-circle" : "ellipse-outline"} size={24} color={bad || soon ? colors.danger : end ? colors.primary : colors.ink3} />}
      trailing={got.applied ? <Ionicons name="chevron-forward" size={18} color={colors.ink3} /> : undefined} onPress={got.applied ? () => router.push("/become-a-driver") : undefined} hint={got.applied ? "Sends a new one" : undefined} />;
  };
  const stopped = got.lack !== null && (got.gate || got.lack.endsWith("ended"));
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Your documents" onBack={goBack} />
      <View testID="papers-screen">
        <Card elevated className="mb-4" testID={stopped ? "papers-stopped" : "papers-good"}>
          <Text variant="title2">{stopped ? "You can't get new stops yet" : "You're good to drive"}</Text>
          <Text variant="body" className="mt-1">{stopped ? (got.applied ? "Send the new one below, and we'll check it." : "Show us your license and insurance card. It takes a minute.") : "We remind you 30 days before anything ends, then 7, then on the day."}</Text>
          {stopped && !got.applied ? <Button title="Call us" className="mt-4" onPress={callSupport} testID="papers-call" /> : null}
        </Card>
        <ListGroup>
          {row("license", "Driver's license")}
          {row("insurance", "Auto insurance")}
          {PAY[got.payout] ? <ListRow testID="papers-payout" title="Getting paid" detail={PAY[got.payout]!} icon={<Ionicons name={got.payout === "ready" ? "checkmark-circle" : "alert-circle"} size={24} color={got.payout === "ready" ? colors.primary : colors.danger} />} trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={() => router.push("/earnings/pay")} /> : null}
        </ListGroup>
      </View>
    </Screen>
  );
}
