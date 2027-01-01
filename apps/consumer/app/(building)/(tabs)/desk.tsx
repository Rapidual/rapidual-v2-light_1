import { useCallback, useState } from "react";
import { AppState, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { addDays, clockLabel, relativeDayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, StatusChip, Text, useTheme } from "@rapidual/ui";
import { atDesk, fetchDay, nextStep, recordDesk, saveSpot, steps, undoDesk, type DeskDay, type DeskEvent, type DeskState, type DeskStop } from "@/building/data";
import { useBuilding, useHere } from "@/building/store";
import { LoadState } from "@/components/LoadState";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { ocToday } from "@/staff/lib/ocDate";
import { useOnReconnect } from "@/store/online";

export const DESK_MS = 30_000;
const KIND = { pickup: "Laundry going out", return: "Laundry coming back", store: "Store delivery" } as const;
const STATE: Record<DeskState, { label: string; tone: "neutral" | "primary" | "accent" | "danger" }> = { planned: { label: "Booked", tone: "neutral" }, coming: { label: "On the way", tone: "primary" }, here: { label: "Driver's here", tone: "accent" }, done: { label: "Done", tone: "neutral" }, problem: { label: "Driver had a problem", tone: "danger" } };
const ASK: Record<DeskEvent, string> = { from_home: "Resident left bags", to_driver: "Gave to the driver", from_driver: "Took in from the driver", to_home: "Gave to the resident" };
const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

/** Today at the front desk: who's coming, what's here, and where it should go. A unit and a count, and nothing about what's inside. */
export default function Desk() {
  const here = useHere(), list = useBuilding((s) => s.list), choose = useBuilding((s) => s.choose);
  const [day, setDay] = useState(ocToday);
  const [got, setGot] = useState<DeskDay | "old" | null | undefined>(undefined);
  const id = here?.id ?? null;
  const load = useCallback(async () => {
    if (!id) return;
    const found = await fetchDay(id, day);
    setGot((was) => found ?? (was && was !== "old" && was.day === day ? was : null));
  }, [id, day]);
  useFocusEffect(useCallback(() => {
    void load();
    const again = setInterval(() => { if (AppState.currentState === "active") void load(); }, DESK_MS);
    return () => clearInterval(again);
  }, [load]));
  useOnReconnect(() => void load());
  if (!here) return null;
  const today = ocToday(), days = [-1, 0, 1, 2, 3].map((n) => addDays(today, n)).map((d) => ({ key: d, label: relativeDayLabel(d) }));
  const stops = got && got !== "old" ? got.stops : [], waiting = stops.filter(atDesk);
  const rest = stops.filter((s) => !atDesk(s));
  return (
    <Screen scroll onRefresh={load}>
      <View testID="desk-screen">
        <Text variant="title" accessibilityRole="header" className="mt-2">{here.name}</Text>
        <Text variant="footnote" className="mt-0.5 mb-4">{here.line1}</Text>
        {list.length > 1 ? <Pills label="Building" testID="desk-building" options={list.map((b) => ({ key: b.id, label: b.name }))} selected={here.id} onSelect={(k) => { setGot(undefined); choose(k); }} className="mb-3" /> : null}
        <Pills label="Day" testID="desk-day" options={days} selected={day} onSelect={(k) => { setGot(undefined); setDay(k); }} className="mb-4" />
        {!got || got === "old" ? <LoadState status={got === undefined ? "loading" : "error"} what="the desk's list" testID="desk" onRetry={() => { setGot(undefined); void load(); }} /> : stops.length === 0 ? (
          <EmptyState testID="desk-empty" title="Nothing for the desk" body="Residents who hand things over here show up once they book." action={{ label: "Check again", onPress: () => void load() }} />
        ) : (
          <>
            {waiting.length > 0 ? <Text variant="heading" accessibilityRole="header" className="mb-3" testID="desk-waiting">{`At your desk, ${waiting.length}`}</Text> : null}
            {waiting.map((s) => <Stop key={s.id} s={s} building={here.id} onChange={load} />)}
            {rest.length > 0 ? <Text variant="heading" accessibilityRole="header" className={`mb-3 ${waiting.length > 0 ? "mt-3" : ""}`}>{relativeDayLabel(day)}</Text> : null}
            {rest.map((s) => <Stop key={s.id} s={s} building={here.id} onChange={load} />)}
          </>
        )}
      </View>
    </Screen>
  );
}

function Stop({ s, building, onChange }: { s: DeskStop; building: string; onChange: () => Promise<void> }) {
  const { colors } = useTheme();
  const [doing, setDoing] = useState<DeskEvent | "spot" | null>(null), [bags, setBags] = useState(""), [spot, setSpot] = useState(s.spot ?? ""), [code, setCode] = useState(s.spotCode ?? "");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const run = async (act: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await act());
    setBusy(false);
    setProblem(no);
    if (!no) { setDoing(null); await onChange(); }
  };
  const next = nextStep(s), count = /^\d{1,2}$/.test(bags.trim()) ? Number(bags.trim()) : null, open = s.state !== "done" && s.state !== "problem";
  // Nothing to take in until the driver has set off.
  const ready = next !== null && !(next === "from_driver" && s.state === "planned") && s.state !== "problem";
  const last = [...steps(s.kind)].reverse().find((e) => s.handoffs[e]) ?? null;
  const when = s.from ? `From ${clockLabel(new Date(s.from))}` : s.by ? `By ${clockLabel(new Date(s.by))}` : null;
  return (
    <Card className="mb-3" testID={`desk-stop-${s.id}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2">{s.unit ? `Unit ${s.unit}` : "No unit given"}</Text>
        <StatusChip label={STATE[s.state].label} tone={STATE[s.state].tone} />
      </View>
      <Text variant="body" className="mt-1">{[KIND[s.kind], s.bags ? bagWord(s.bags) : null].filter(Boolean).join(", ")}</Text>
      {when || s.driver ? <Text variant="footnote" className="mt-0.5">{[s.state === "done" ? null : when, s.driver ? `Driver: ${s.driver}` : null].filter(Boolean).join(". ")}</Text> : null}
      {steps(s.kind).map((e) => { const h = s.handoffs[e]; return h ? <View key={e} className="flex-row items-center mt-2" testID={`desk-did-${e}-${s.id}`}><Ionicons name="checkmark-circle" size={18} color={colors.primary} /><Text variant="body" className="ml-2 flex-1">{`${ASK[e]}, ${bagWord(h.bags)}, ${clockLabel(new Date(h.at))}`}</Text></View> : null; })}
      {s.spot && doing !== "spot" ? <Text variant="body" className="mt-2">{`Leave at: ${s.spot}${s.spotCode ? `, code ${s.spotCode}` : ""}`}</Text> : null}
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert" testID={`desk-problem-${s.id}`}>{problem}</Text> : null}
      {doing === "spot" ? (
        <View className="mt-3">
          <Input label="Where should it go?" value={spot} onChangeText={setSpot} maxLength={60} placeholder="Locker 12, or Package room" testID={`desk-spot-${s.id}`} />
          <Input label="Code (optional)" value={code} onChangeText={setCode} maxLength={20} autoCapitalize="characters" autoCorrect={false} testID={`desk-code-${s.id}`} />
          <Text variant="footnote" className="-mt-2 mb-3">Only the driver sees it. The code is erased once they&apos;re done.</Text>
          <Button title="Send it to the driver" size="md" loading={busy} disabled={spot.trim().length < 2} onPress={() => void run(() => saveSpot(building, s.id, spot, code))} testID={`desk-spot-save-${s.id}`} />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setDoing(null)} />
        </View>
      ) : doing ? (
        <View className="mt-3">
          <Input label="How many bags?" value={bags} onChangeText={setBags} keyboardType="number-pad" maxLength={2} testID={`desk-bags-${s.id}`} />
          <Button title={ASK[doing]} size="md" loading={busy} disabled={!count || count > 40} onPress={() => void run(() => recordDesk(building, s.id, doing, count!))} testID={`desk-save-${s.id}`} />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setDoing(null)} />
        </View>
      ) : (
        <View className="flex-row flex-wrap mt-3" style={{ gap: 8 }}>
          {ready && next ? <Button title={ASK[next]} size="md" onPress={() => { setBags(String(s.handoffs[steps(s.kind)[0]]?.bags ?? s.bags ?? "")); setProblem(null); setDoing(next); }} testID={`desk-${next}-${s.id}`} /> : null}
          {open && s.kind !== "pickup" && !s.handoffs.from_driver ? <Button title={s.spot ? "Change where it goes" : "Say where it goes"} variant="secondary" size="md" onPress={() => { setProblem(null); setDoing("spot"); }} testID={`desk-where-${s.id}`} /> : null}
          {last ? <Button title="Undo" variant="ghost" size="md" loading={busy} onPress={() => void run(() => undoDesk(building, s.id, last))} testID={`desk-undo-${s.id}`} /> : null}
        </View>
      )}
    </Card>
  );
}
