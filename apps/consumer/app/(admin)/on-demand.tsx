import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { Button, Card, ConfirmSheet, Input, Screen, Text, SwitchRow, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { adminCancel, ago, fetchBoard, LATE, setOnDemand, setTester, STATE, type Board, type BoardJob, type Person } from "@/lib/adminNumbers";
import { outcome } from "@/lib/haptics";

const POLL_MS = 10_000;
type Ask = { kind: "open" } | { kind: "cancel"; job: BoardJob } | null;

function Testers({ title, empty, as, people, onChange }: { title: string; empty: string; as: "customer" | "driver"; people: Person[]; onChange: () => Promise<void> }) {
  const { colors } = useTheme();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (who: string, on: boolean) => {
    setBusy(true);
    const problem = outcome(await setTester(who, as, on));
    if (!problem && on) setEmail("");
    setError(problem);
    await onChange();
    setBusy(false);
  };
  return (
    <Card className="mb-4" testID={`testers-${as}`}>
      <Text variant="headline" accessibilityRole="header">{title}</Text>
      {people.length === 0 ? <Text variant="footnote" className="mt-1">{empty}</Text> : null}
      {people.map((p) => (
        <View key={p.id} className="flex-row items-center border-t border-line mt-2 pt-1">
          <Text variant="body" className="flex-1">{p.name}</Text>
          <Pressable onPress={() => void change(p.id, false)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={22} color={colors.ink2} />
          </Pressable>
        </View>
      ))}
      <Input className="mt-3" label="Add by email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" testID={`tester-email-${as}`} />
      {error ? <Text variant="body" className="mt-2 text-danger" accessibilityRole="alert">{error}</Text> : null}
      <Button title="Add" variant="secondary" size="md" className="mt-3" disabled={!email.includes("@")} loading={busy} onPress={() => void change(email, true)} testID={`tester-add-${as}`} />
    </Card>
  );
}

/** Admin: every "Pick up now" pickup under way, what needs a look first, and the switches. */
export default function OnDemand() {
  const goBack = useGoBack("/(admin)/admin-account");
  const { colors } = useTheme();
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const read = await fetchBoard();
    setFailed(!read);
    // A failed refresh keeps the last board, and says so.
    if (read) setBoard(read);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => {
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    const problem = outcome(await work());
    setError(problem);
    await load();
    setBusy(false);
    if (!problem) setAsk(null);
  };
  const offers = board ? board.offers !== "off" : false;

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-3">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>Pick up now</Text>
      </View>
      {!board ? <LoadState status={failed ? "error" : "loading"} what="Pick up now" testID="board" onRetry={() => void load()} /> : (
        <>
          {failed ? <Text variant="footnote" className="mb-3 text-danger" testID="board-stale">This may be out of date. We couldn't refresh it.</Text> : null}
          {error && !ask ? <Text variant="body" className="mb-3 text-danger" accessibilityRole="alert">{error}</Text> : null}
          <Card className="mb-4">
            <Text variant="headline" className="pb-3">{board.online} {board.online === 1 ? "driver" : "drivers"} online for trips</Text>
            <SwitchRow className="border-t border-line" testID="switch-enabled" on={board.enabled} busy={busy} label="Open to customers" detail={board.enabled ? "Anyone in the 21 pilot ZIPs, 8 AM to 8 PM" : "Only the test customers below can see it"} onPress={() => (board.enabled ? void run(() => setOnDemand(false, offers)) : setAsk({ kind: "open" }))} />
            <SwitchRow className="border-t border-line" testID="switch-offers" on={offers} busy={busy} label="Offer trips to test drivers" detail={board.offers === "live" ? "On for every driver" : offers ? "Only the test drivers below get offers" : "Nobody gets an offer"} onPress={() => void run(() => setOnDemand(board.enabled, !offers))} />
          </Card>

          <Text variant="title2" className="mb-3" accessibilityRole="header">{board.jobs.length === 0 ? "Nothing under way" : `${board.jobs.length} under way`}</Text>
          {board.jobs.map((j) => (
            <Card key={j.id} className="mb-3" testID={`job-${j.id}`} style={j.late ? { borderColor: colors.danger } : undefined}>
              {j.late ? <View className="flex-row items-center mb-2"><Ionicons name="alert-circle" size={18} color={colors.danger} /><Text variant="headline" className="ml-2 text-danger" style={{ flexShrink: 1 }}>{LATE[j.late] ?? "Needs a look"}</Text></View> : null}
              <Text variant="headline">{STATE[j.state] ?? j.state} · {ago(j.minutes)}</Text>
              <Text variant="body" className="mt-1">{[j.customer, `${j.bags} ${j.bags === 1 ? "bag" : "bags"}`, j.city].filter(Boolean).join(" · ")}</Text>
              {j.driver ? <Text variant="footnote" className="mt-0.5">Driver: {j.driver}</Text> : null}
              {j.canCancel ? <Button title="Cancel for free" variant="ghost" size="md" className="mt-2" testID={`job-cancel-${j.id}`} onPress={() => { setError(null); setAsk({ kind: "cancel", job: j }); }} /> : null}
            </Card>
          ))}
          <View className="mt-3" />
          <Testers as="customer" title="Test customers" empty="Nobody yet. They can use it while it's closed to everyone else." people={board.customers} onChange={load} />
          <Testers as="driver" title="Test drivers" empty="Nobody yet. Only approved drivers can be added." people={board.drivers} onChange={load} />
        </>
      )}
      <ConfirmSheet
        open={ask !== null} testID="board-sheet" destructive={ask?.kind === "cancel"} busy={busy} error={ask ? error : null}
        title={ask?.kind === "cancel" ? `Cancel ${ask.job.customer}'s pickup?` : "Open it to every customer?"}
        body={ask?.kind === "cancel" ? "They aren't charged, and the hold on their card is released." : offers ? "Everyone in the 21 pilot ZIPs will see Pick up now, 8 AM to 8 PM. Only your test drivers will get the trips." : "Everyone in the 21 pilot ZIPs will see Pick up now, 8 AM to 8 PM. No driver is getting offers yet. Each request would end with \"No drivers nearby.\""}
        confirmLabel={ask?.kind === "cancel" ? "Cancel pickup" : "Open it"} cancelLabel="Not now"
        onConfirm={() => void run(() => (ask?.kind === "cancel" ? adminCancel(ask.job.id) : setOnDemand(true, offers)))} onCancel={() => { setAsk(null); setError(null); }}
      />
    </Screen>
  );
}
