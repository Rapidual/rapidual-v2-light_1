import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { BottomSheet, Button, EmptyState, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { shortDayLabel } from "@rapidual/shared";
import { fetchSwitches, setSwitch, stateWords, type AdminSwitch } from "@/admin/switches";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { success } from "@/lib/haptics";
import { Header } from "@/sameday/parts";

/** Ops: what's on, and what each one needs before it can be. The server has the last word. */
export default function Switches() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [all, setAll] = useState<AdminSwitch[] | "old" | null | undefined>(undefined), [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { const got = await fetchSwitches(); setAll((was) => got ?? (Array.isArray(was) ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!Array.isArray(all)) {
    return (
      <Screen>
        <Header title="Switches" onBack={goBack} />
        {all === "old" ? <EmptyState testID="switches-old" title="The server doesn't have this yet" body="Apply migration 0141 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={all === null ? "error" : "loading"} what="the switches" testID="switches" onRetry={load} />}
      </Screen>
    );
  }
  const on = all.filter((s) => s.state !== "off"), off = all.filter((s) => s.state === "off"), picked = all.find((s) => s.key === open) ?? null;
  const list = (rows: AdminSwitch[]) => <ListGroup className="mb-6">{rows.map((s) => <ListRow key={s.key} title={s.title} value={stateWords(s)} onPress={() => setOpen(s.key)} testID={`switch-${s.key}`} />)}</ListGroup>;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Switches" onBack={goBack} />
      <View testID="switches-screen">
        <Text variant="body" className="mb-5">They&apos;re in the order they can go on. Turning one off always works, and takes effect right away.</Text>
        {on.length > 0 ? <><Text variant="title2" accessibilityRole="header" className="mb-3">On</Text>{list(on)}</> : null}
        {off.length > 0 ? <><Text variant="title2" accessibilityRole="header" className="mb-3">Off</Text>{list(off)}</> : null}
      </View>
      <BottomSheet open={picked !== null} onClose={() => setOpen(null)} closeLabel="Close" testID="switch-sheet">
        {/* What's missing can change with any of them, so the whole list is read again. */}
        {picked ? <One key={picked.key} s={picked} onDone={async (now) => { setAll((was) => (Array.isArray(was) ? was.map((x) => (x.key === now.key ? now : x)) : was)); setOpen(null); await load(); }} onClose={() => setOpen(null)} /> : null}
      </BottomSheet>
    </Screen>
  );
}

function One({ s, onDone, onClose }: { s: AdminSwitch; onDone: (now: AdminSwitch) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState<"off" | "you" | "on" | null>(null), [problem, setProblem] = useState<string | null>(null);
  const flip = async (to: "off" | "you" | "on") => {
    if (busy) return;
    setBusy(to); setProblem(null);
    const now = await setSwitch(s.key, to);
    setBusy(null);
    if (typeof now === "string") return setProblem(now);
    success();
    await onDone(now);
  };
  const waiting = s.state !== "on" && s.missing.length > 0;
  return (
    <View testID={`switch-open-${s.key}`}>
      <Text variant="title2" accessibilityRole="header">{s.title}</Text>
      <Text variant="body" className="mt-2">{s.says}</Text>
      {waiting ? (
        <View className="mt-4" testID="switch-missing">
          <Text variant="headline">Before it can go on</Text>
          {s.missing.map((m) => <Text key={m} variant="body" className="mt-1">{m}</Text>)}
        </View>
      ) : null}
      {s.asks && s.state !== "on" && !waiting ? (
        <View className="mt-4" testID="switch-asks">
          <Text variant="headline">Make sure this is true</Text>
          <Text variant="body" className="mt-1">{s.asks}</Text>
        </View>
      ) : null}
      {s.changed ? <Text variant="footnote" className="mt-4">{`Last changed by ${s.changed.by}, ${shortDayLabel(s.changed.at)}`}</Text> : null}
      {problem ? <Text variant="body" className="mt-4 text-danger" accessibilityRole="alert" testID="switch-problem">{problem}</Text> : null}
      {s.state !== "on" && !waiting ? <Button title="Turn on for everyone" className="mt-6" loading={busy === "on"} disabled={busy !== null} onPress={() => void flip("on")} testID="switch-on" /> : null}
      {(s.state === "off" || s.state === "some") && s.tries && !waiting ? <Button title="Try it myself first" variant="secondary" className="mt-3" loading={busy === "you"} disabled={busy !== null} onPress={() => void flip("you")} testID="switch-you" /> : null}
      {s.state !== "off" ? <Button title="Turn off" variant="destructive" className="mt-3" loading={busy === "off"} disabled={busy !== null} onPress={() => void flip("off")} testID="switch-off" /> : null}
      <Button title="Close" variant="ghost" className="mt-2" disabled={busy !== null} onPress={onClose} testID="switch-close" />
    </View>
  );
}
