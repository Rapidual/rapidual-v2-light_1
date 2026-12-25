import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { addDays, clockLabel, pacificDate, yearDayLabel } from "@rapidual/shared";
import { Button, Card, ConfirmSheet, EmptyState, Input, StatusChip, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { fetchDrivers, pauseDriver, resumeDriver, type Driver } from "@/admin/data";
import { Call, DASH, Figure, Figures } from "@/admin/parts";
import { outcome } from "@/lib/haptics";

/** Warns this long before a license or insurance runs out. The driver hears about it too. */
export const SOON_DAYS = 30;

/** Admin: everyone who can drive, and pausing someone. */
export function ActiveDrivers() {
  const [list, setList] = useState<Driver[] | null | undefined>(undefined);
  const load = useCallback(async () => { const next = await fetchDrivers(); setList((was) => next ?? was ?? null); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!list) return <LoadState status={list === null ? "error" : "loading"} what="drivers" testID="drivers" onRetry={() => { setList(undefined); void load(); }} />;
  if (list.length === 0) return <EmptyState testID="drivers-none" title="No drivers yet" body="People show here once you approve them." action={{ label: "Check again", onPress: () => void load() }} />;
  return <>{list.map((d) => <DriverCard key={d.id} driver={d} onChange={load} />)}</>;
}

function Expiry({ what, day }: { what: string; day: string | null }) {
  const today = pacificDate();
  if (!day) return null;
  const over = day <= today, soon = !over && day <= addDays(today, SOON_DAYS);
  return <Text variant="footnote" className={`mt-1 ${over || soon ? "text-danger" : ""}`}>{what} {over ? "ran out" : "runs out"} {yearDayLabel(day)}</Text>;
}

function DriverCard({ driver: d, onChange }: { driver: Driver; onChange: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paused = d.pausedAt !== null;
  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    const problem = outcome(await work());
    setBusy(false);
    setError(problem);
    if (problem) return;
    setAsking(false);
    setNote("");
    await onChange();
  };
  return (
    <Card className="mb-4" testID={`driver-${d.id}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2" style={{ flexShrink: 1 }}>{d.name}</Text>
        <StatusChip label={paused ? "Paused" : d.onlineSince ? "Online" : "Off shift"} tone={paused ? "danger" : d.onlineSince ? "primary" : "neutral"} />
      </View>
      {d.onlineSince ? <Text variant="footnote" className="mt-1">Since {clockLabel(d.onlineSince)}</Text> : null}
      {paused && d.pausedNote ? <Text variant="body" className="mt-1" testID="driver-paused-note">{d.pausedNote}</Text> : null}
      {d.vehicle ? <Text variant="body" className="mt-1">{[d.vehicle, d.plate].filter(Boolean).join(", ")}</Text> : null}
      <Call who={d.name} phone={d.phone} />
      <View className="mt-2"><Figures>
        <Figure label="Left today" value={String(d.openToday)} />
        <Figure label="Done today" value={String(d.doneToday)} />
        <Figure label="Done in 7 days" value={String(d.doneWeek)} />
        <Figure label="Rating" value={d.rating === null ? DASH : `${d.rating.toFixed(1)} of 5`} note={d.ratings > 0 ? `${d.ratings} ${d.ratings === 1 ? "rating" : "ratings"}` : undefined} />
      </Figures></View>
      <Expiry what="License" day={d.licenseExpires} />
      <Expiry what="Insurance" day={d.insuranceExpires} />
      {paused ? (
        <>
          {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{error}</Text> : null}
          <Button title="Let them drive again" size="md" className="mt-4" loading={busy} onPress={() => void run(() => resumeDriver(d.id))} testID={`resume-${d.id}`} />
        </>
      ) : asking ? (
        <View className="mt-4 pt-4 border-t border-line">
          <Input label="Why? Only the team sees this." value={note} onChangeText={setNote} maxLength={300} multiline testID="pause-note" />
          <PauseButton driver={d} ready={note.trim().length >= 2} busy={busy} error={error} onPause={() => void run(() => pauseDriver(d.id, note.trim()))} />
          <Button title="Never mind" variant="ghost" className="mt-1" onPress={() => { setAsking(false); setError(null); }} />
        </View>
      ) : <Button title="Pause this driver" size="md" variant="secondary" className="mt-4" onPress={() => setAsking(true)} testID={`pause-${d.id}`} />}
    </Card>
  );
}

function PauseButton({ driver: d, ready, busy, error, onPause }: { driver: Driver; ready: boolean; busy: boolean; error: string | null; onPause: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button title="Pause" size="md" disabled={!ready} onPress={() => setOpen(true)} testID="pause-review" />
      <ConfirmSheet
        open={open}
        title={`Pause ${d.name}?`}
        body={`They stop getting stops, and we tell them to call support.${d.openToday > 0 ? ` Their ${d.openToday} open ${d.openToday === 1 ? "stop goes" : "stops go"} back to Assign.` : ""} You can bring them back any time.`}
        confirmLabel="Pause"
        cancelLabel="Go back"
        destructive
        busy={busy}
        error={error}
        onConfirm={onPause}
        onCancel={() => setOpen(false)}
        testID="pause-confirm"
      />
    </>
  );
}
