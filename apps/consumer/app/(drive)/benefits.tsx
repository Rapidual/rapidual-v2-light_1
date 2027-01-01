import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { dayLabel, pacificDate } from "@rapidual/shared";
import { Button, Card, EmptyState, Screen, Text } from "@rapidual/ui";
import { Figure, Figures } from "@/admin/parts";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";
import { PhotoRows } from "@/staff/components/PhotoRows";
import { fetchHealth, hours, quarterName, sendProof, type Health, type Quarter } from "@/staff/data/benefits";
import { formatUsd } from "@/staff/lib/money";

/** Prop 22's health stipend: the hours so far, what they pay, and where to send proof. */
export default function Benefits() {
  const goBack = useGoBack("/(drive)/drive-account");
  const [got, setGot] = useState<Health | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchHealth(); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old" || !got.on || !got.now) return (
    <Screen>
      <Header title="Health stipend" onBack={goBack} />
      {got === "old" || (got && !got.on) ? <EmptyState testID="benefits-off" title="This isn't open yet" action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="your stipend" testID="benefits" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  const today = pacificDate();
  // Last quarter's money comes first, while there's still something to do or see.
  const before = got.before && got.before.minutes > 0 && (got.before.paid !== null || got.before.lastDay >= today || got.before.proof !== null) ? got.before : null;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Health stipend" onBack={goBack} />
      <View testID="benefits-screen">
        {before ? <OneQuarter q={before} onChange={load} /> : null}
        <OneQuarter q={got.now} onChange={load} />
        <Text variant="body" className="mt-2">California's Prop 22 helps pay for your health plan when you average 15 or more engaged hours a week over a quarter. At 25, it's double.</Text>
        <Text variant="body" className="mt-3">You need your own plan, in your name. One from an employer, Medicare, or Medi-Cal doesn't count. We ask for proof each quarter, and pay within 15 days of the quarter's end, or of your proof if that's later.</Text>
        <Text variant="footnote" className="mt-3">Engaged time starts when you accept a stop and ends when it's done. If you drive for other companies too, you can get a stipend from each.</Text>
      </View>
    </Screen>
  );
}

function OneQuarter({ q, onChange }: { q: Quarter; onChange: () => Promise<void> }) {
  const [adding, setAdding] = useState(false), [uris, setUris] = useState<string[]>([]), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const next = q.tier === 100 ? null : q.tier === 50 ? { at: q.fullMinutes, cents: q.fullCents } : { at: q.halfMinutes, cents: q.halfCents };
  const title = q.paid ? `${formatUsd(q.paid.cents)} added to your pay` : q.amountCents > 0 ? `${formatUsd(q.amountCents)} ${q.closed ? "is yours" : "so far"}` : q.closed ? "Not this quarter" : "Nothing yet";
  const body = q.paid ? `On ${dayLabel(q.paid.at.slice(0, 10))}.` : q.closed && q.amountCents === 0 ? `You drove ${hours(q.minutes)}. It starts at ${hours(q.halfMinutes)}.`
    : !q.closed && next ? `${hours(Math.max(0, next.at - q.minutes))} more by ${dayLabel(q.ends)}${next.cents ? ` makes it ${formatUsd(next.cents)}` : " is the next step"}.` : !q.closed ? "You've reached the most it pays." : q.proof?.status === "approved" ? "It's on its way." : `Send proof of your health plan by ${dayLabel(q.lastDay)}.`;
  const send = async () => {
    if (uris.length === 0 || busy) return;
    setBusy(true);
    const no = outcome(await sendProof(q.quarter, uris));
    setBusy(false);
    setProblem(no);
    if (!no) { setAdding(false); setUris([]); await onChange(); }
  };
  const wants = !q.paid && q.proof?.status !== "approved" && (!q.closed || q.amountCents > 0);
  return (
    <Card elevated className="mb-4" testID={`stipend-${q.quarter}`}>
      <Text variant="subhead">{quarterName(q.quarter)}</Text>
      <Text variant="title2" className="mt-1" testID="stipend-amount">{title}</Text>
      <Text variant="body" className="mt-1">{body}</Text>
      <View className="mt-4"><Figures>
        <Figure label={q.closed ? "Engaged hours" : "Engaged hours so far"} value={hours(q.minutes).replace(" hours", "")} testID="stipend-hours" />
        <Figure label="For the first level" value={hours(q.halfMinutes).replace(" hours", "")} />
        <Figure label="For the full amount" value={hours(q.fullMinutes).replace(" hours", "")} />
      </Figures></View>
      {q.proof && !q.paid ? <Text variant="body" className={`mt-4 ${q.proof.status === "returned" ? "text-danger" : ""}`} testID="proof-status">{q.proof.status === "approved" ? "Your coverage is approved." : q.proof.status === "submitted" ? "We're checking your coverage." : `Please send it again: ${q.proof.note ?? "we couldn't read it"}`}</Text> : null}
      {!wants ? null : adding ? (
        <View className="mt-4">
          <Text variant="body" className="mb-3">Your insurance card, or a letter from your plan. It has to show your name and the plan's.</Text>
          <PhotoRows uris={uris} max={3} add="Add a photo of it" onChange={setUris} disabled={busy} />
          <Text variant="footnote" className="mt-3">Only Rapidual's team can see it.</Text>
          {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="proof-problem">{problem}</Text> : null}
          <Button title="Send it" className="mt-4" disabled={uris.length === 0} loading={busy} onPress={() => void send()} testID="proof-send" />
          <Button title="Not now" variant="ghost" size="md" className="mt-1" disabled={busy} onPress={() => setAdding(false)} />
        </View>
      ) : <Button title={q.proof ? "Send a new one" : "Send proof of coverage"} variant={q.closed || q.proof?.status === "returned" ? "primary" : "secondary"} className="mt-4" onPress={() => setAdding(true)} testID={`proof-add-${q.quarter}`} />}
    </Card>
  );
}
