import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { momentLabel, whenLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text } from "@rapidual/ui";
import { Call, Figure, Figures, Segments } from "@/admin/parts";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";
import { fetchLog, resend, type Sent, type SentState, type UpdateLog } from "@/updates/data";

const STEP: Record<string, string> = { order_confirmed: "Order confirmed", store_purchased: "Store order bought", substitution_needed: "Question about a swap", driver_en_route: "Driver on the way", at_washhq: "At WashHQ", ready_for_return: "Laundry is clean", delivered_with_photo: "Delivered" };
const STATE: Record<SentState, string> = { seen: "They opened it", sent: "Reached their phone", muted: "They turned these off. It's in the app", no_phone: "They don't have notifications on. It's only in the app", failed: "Didn't get there", waiting: "Waiting for morning", sending: "Going out now" };

/** Ops: every step we told a customer about, and the ones that didn't get there. */
export default function Updates() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [only, setOnly] = useState<"trouble" | "all">("trouble"), [typed, setTyped] = useState(""), [find, setFind] = useState("");
  const [got, setGot] = useState<UpdateLog | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchLog(only, find); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, [only, find]);
  useFocusEffect(useCallback(() => { void load(); const every = setInterval(() => void load(), 30_000); return () => clearInterval(every); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Messages to customers" onBack={goBack} />
      {got === "old" ? <EmptyState testID="updates-old" title="The server doesn't have this yet" body="Apply migration 0130 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="the messages" testID="updates" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Messages to customers" onBack={goBack} />
      <View testID="updates-screen">
        <Card elevated className="mb-4">
          <Figures>
            <Figure label="Today" value={String(got.day)} />
            <Figure label="Didn't get there" value={String(got.trouble)} testID="updates-trouble" />
          </Figures>
          {got.on ? null : <Text variant="body" className="mt-3">Order messages are off, so only the messages we already sent are here.</Text>}
        </Card>
        <Segments label="What to see" options={[{ id: "trouble", label: "Didn't get there" }, { id: "all", label: "All of them" }]} value={only} onChange={(o) => { setGot(undefined); setOnly(o); }} />
        <Input label="Find a customer or order" value={typed} onChangeText={setTyped} onSubmitEditing={() => setFind(typed.trim())} onBlur={() => setFind(typed.trim())} placeholder="A name, or the last 4 of the order" returnKeyType="search" autoCorrect={false} testID="updates-find" />
        {got.rows.length === 0 ? <EmptyState testID="updates-none" title={find ? "Nothing matches" : only === "trouble" ? "Everything got there" : "No messages this week"} action={{ label: "Check again", onPress: () => void load() }} /> : got.rows.map((r) => <Row key={r.key} r={r} onDone={load} />)}
      </View>
    </Screen>
  );
}
function Row({ r, onDone }: { r: Sent; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const bad = r.state === "failed" || r.state === "no_phone", swap = r.milestone === "substitution_needed";
  const again = async () => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await resend(r.key));
    setBusy(false);
    setProblem(no);
    if (!no) await onDone();
  };
  return (
    <Card className="mb-3" testID={`update-${r.key}`}>
      <Text variant="headline">{`${STEP[r.milestone] ?? "Update"}. ${r.name}`}</Text>
      <Text variant="footnote" className="mt-0.5">{[momentLabel(r.at), r.order ? `order #${r.order.slice(-4).toUpperCase()}` : null].filter(Boolean).join(", ")}</Text>
      <Text variant="body" className={`mt-2 ${bad ? "text-danger" : ""}`} testID={`update-state-${r.key}`}>{r.state === "waiting" && r.nextAt ? `Goes out ${whenLabel(r.nextAt)}` : STATE[r.state]}</Text>
      {r.body ? <Text variant="body" className="mt-1">{r.body}</Text> : null}
      {r.resent > 0 ? <Text variant="footnote" className="mt-1">{`Sent again ${r.resent === 1 ? "once" : `${r.resent} times`}`}</Text> : null}
      {bad && swap && r.canResend ? <Text variant="body" className="mt-2">They have a clock on this one. Call if it doesn't go through.</Text> : null}
      {bad ? <Call who={r.name} phone={r.phone} /> : null}
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert" testID="update-problem">{problem}</Text> : null}
      {r.state === "failed" && r.canResend ? <Button title="Send it again" size="md" className="mt-3" loading={busy} onPress={() => void again()} testID={`update-again-${r.key}`} /> : null}
    </Card>
  );
}
