import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Button, Card, EmptyState, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { DASH, Figure, Figures } from "@/admin/parts";
import { REASON, decideNeighbor, fetchNeighbors, type NeighborBoard, type NeighborCase, type NeighborZip } from "@/admin/neighbors";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";
import { formatUsd } from "@/staff/lib/money";

const stops = (n: number | null) => (n === null ? "no pickup days yet" : `${n} stops a day`);
const change = (z: NeighborZip) => (z.stopsNow === null ? "No pickup days in the last four weeks" : z.stopsBefore === null ? `${stops(z.stopsNow)} now` : `${stops(z.stopsNow)} now, ${z.stopsBefore} the four weeks before`);

/** Ops: what neighbor credits cost, and whether streets are filling in. */
export default function Neighbors() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [b, setB] = useState<NeighborBoard | "old" | null | undefined>(undefined);
  const load = useCallback(async () => { const found = await fetchNeighbors(); setB((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!b || b === "old") {
    return (
      <Screen>
        <Header title="Neighbors" onBack={goBack} />
        {b === "old" ? <EmptyState testID="neighbors-old" title="The server doesn't have this yet" body="Apply migration 0126 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={b === null ? "error" : "loading"} what="neighbors" testID="neighbors" onRetry={() => { setB(undefined); void load(); }} />}
      </Screen>
    );
  }
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Neighbors" onBack={goBack} />
      <View testID="neighbors-screen">
        <Text variant="body" className="mb-4">{b.terms ? `A new neighbor gets ${formatUsd(b.terms.friendCents)} off. The one who sent them earns ${formatUsd(b.terms.creditCents)} when that first laundry is home and paid for.` : "Neighbor codes are off. They open once both amounts are set."}</Text>
        <Card elevated className="mb-4">
          <Figures>
            <Figure label="Joined with a code" value={String(b.joined)} />
            <Figure label="Had laundry done" value={String(b.ordered)} testID="neighbors-ordered" />
            <Figure label="Credits given" value={formatUsd(b.givenCents)} note={`${formatUsd(b.usedCents)} used`} />
            <Figure label="Cost for each one" value={b.ordered > 0 ? formatUsd(Math.round(b.givenCents / b.ordered)) : DASH} testID="neighbors-cost" />
          </Figures>
          <Text variant="body" className="mt-4">{`${b.close} of ${b.ordered} live within half a mile of whoever sent them.`}</Text>
        </Card>
        {b.waiting.length > 0 ? <Text variant="title2" accessibilityRole="header" className="mb-3">Needs you</Text> : null}
        {b.waiting.map((c) => <Waiting key={c.friendId} c={c} onDone={load} />)}
        <Text variant="title2" accessibilityRole="header" className="mt-2 mb-3">By ZIP</Text>
        {b.zips.length === 0 ? <Text variant="body" className="mb-4">No neighbors have booked yet.</Text> : <ListGroup className="mb-4">{b.zips.map((z) => <ListRow key={z.zip} title={`${z.zip}, ${z.ordered} of ${z.joined} had laundry done`} detail={change(z)} value={formatUsd(z.givenCents)} testID={`neighbors-${z.zip}`} />)}</ListGroup>}
        {b.refused.length > 0 ? (
          <>
            <Text variant="title2" accessibilityRole="header" className="mt-2 mb-3">No credit given</Text>
            <ListGroup>{b.refused.map((c) => <ListRow key={c.friendId} title={`${c.friend}, from ${c.referrer}`} detail={REASON[c.reason ?? ""] ?? "Not eligible"} />)}</ListGroup>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

function Waiting({ c, onDone }: { c: NeighborCase; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null), [problem, setProblem] = useState<string | null>(null);
  const decide = async (give: boolean) => {
    if (busy) return;
    setBusy(give ? "yes" : "no");
    const no = outcome(await decideNeighbor(c.friendId, give));
    setProblem(no);
    if (!no) await onDone();
    setBusy(null);
  };
  return (
    <Card className="mb-4" testID={`neighbor-waiting-${c.friendId}`}>
      <Text variant="headline">{`${c.friend}, from ${c.referrer}`}</Text>
      <Text variant="body" className="mt-1">{`Their first laundry is done. We couldn't check the card against other accounts.${c.miles !== null ? ` They live ${c.miles < 0.1 ? "less than 0.1" : c.miles} miles apart.` : ""}`}</Text>
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
      <Button title="Give the credit" className="mt-4" loading={busy === "yes"} disabled={busy !== null} onPress={() => void decide(true)} testID="neighbor-give" />
      <Button title="Don't give it" variant="ghost" className="mt-2" loading={busy === "no"} disabled={busy !== null} onPress={() => void decide(false)} testID="neighbor-refuse" />
    </Card>
  );
}
