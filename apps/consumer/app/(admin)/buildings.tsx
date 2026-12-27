import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { dayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, StatusChip, SwitchRow, Text } from "@rapidual/ui";
import { fetchAll, saveBuilding, setPerson, type Building, type BuildingForm, type Buildings } from "@/building/data";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";

const EMPTY: BuildingForm = { name: "", line1: "", city: "", zip: "", units: "", code: "", driverNote: "", active: true };
const formOf = (b: Building): BuildingForm => ({ name: b.name, line1: b.line1, city: b.city, zip: b.zip, units: b.units ? String(b.units) : "", code: b.code ?? "", driverNote: b.driverNote ?? "", active: b.active });

/** Admin: the buildings with a front desk on Rapidual, who works there, and any count that doesn't match ours. */
export default function BuildingsScreen() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [got, setGot] = useState<Buildings | "old" | null | undefined>(undefined);
  const [editing, setEditing] = useState<Building | "new" | null>(null);
  const load = useCallback(async () => { const found = await fetchAll(); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Buildings" onBack={goBack} />
      {got === "old" ? <EmptyState testID="buildings-old" title="The server doesn't have this yet" body="Apply migration 0135 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="the buildings" testID="buildings" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  if (editing) return <Form building={editing === "new" ? null : editing} onBack={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Buildings" onBack={goBack} />
      <View testID="buildings-screen">
        {got.on ? null : <Text variant="body" className="mb-4" testID="buildings-off">This is off, so nobody at a desk can open theirs yet. Turn it on in Admin, Account, Switches.</Text>}
        {got.buildings.length === 0 ? <EmptyState testID="buildings-none" title="No buildings yet" body="Add one, then the people at its front desk." action={{ label: "Add a building", onPress: () => setEditing("new"), testID: "buildings-add" }} /> : (
          <>
            <Button title="Add a building" className="mb-4" onPress={() => setEditing("new")} testID="buildings-add" />
            {got.buildings.map((b) => <BuildingCard key={b.id} b={b} onEdit={() => setEditing(b)} onChange={load} />)}
          </>
        )}
      </View>
    </Screen>
  );
}

function BuildingCard({ b, onEdit, onChange }: { b: Building; onEdit: () => void; onChange: () => Promise<void> }) {
  const [adding, setAdding] = useState(false), [email, setEmail] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const change = async (who: string, on: boolean) => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await setPerson(b.id, who, on));
    setBusy(false);
    setProblem(no);
    if (!no) { setAdding(false); setEmail(""); await onChange(); }
  };
  return (
    <Card className="mb-4" testID={`building-${b.id}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2">{b.name}</Text>
        <StatusChip label={b.active ? "On" : "Off"} tone={b.active ? "primary" : "neutral"} />
      </View>
      <Text variant="body" className="mt-1">{`${b.line1}, ${b.city} ${b.zip}`}</Text>
      <Text variant="footnote" className="mt-1">{[`${b.addresses} saved ${b.addresses === 1 ? "address" : "addresses"}`, b.units ? `${b.units} units` : null, b.code ? `code ${b.code}` : null].filter(Boolean).join(", ")}</Text>
      {b.driverNote ? <Text variant="footnote" className="mt-1">{`Drivers see: ${b.driverNote}`}</Text> : null}
      {b.counts.map((c) => <Text key={`${c.stopId}`} variant="body" className="text-danger mt-3" testID={`building-count-${c.stopId}`}>{`${c.unit ? `Unit ${c.unit}` : "No unit"}, ${dayLabel(c.day)}: the desk counted ${c.theirs}, and we have ${c.ours ?? "no count"}`}</Text>)}
      <Text variant="label" className="mt-4">At the desk</Text>
      {b.people.length === 0 ? <Text variant="body" className="mt-1">Nobody yet</Text> : b.people.map((p) => (
        <View key={p.id} className="flex-row flex-wrap items-center justify-between mt-2" style={{ gap: 8 }}>
          <View style={{ flexShrink: 1 }}>{p.name ? <Text variant="body">{p.name}</Text> : null}<Text variant="footnote">{p.email}</Text></View>
          <Button title="Remove" variant="ghost" size="md" loading={busy} accessibilityLabel={`Remove ${p.name ?? p.email}`} onPress={() => void change(p.email, false)} testID={`building-remove-${p.id}`} />
        </View>
      ))}
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="building-problem">{problem}</Text> : null}
      {adding ? (
        <View className="mt-3">
          <Input label="Their email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} testID="building-email" />
          <Text variant="footnote" className="-mt-2 mb-3">They need a Rapidual account first. They&apos;ll see units and bag counts, and nothing else about residents.</Text>
          <Button title="Add them" size="md" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} onPress={() => void change(email, true)} testID="building-email-add" />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setAdding(false)} />
        </View>
      ) : (
        <View className="flex-row flex-wrap mt-4" style={{ gap: 8 }}>
          <Button title="Add someone" variant="secondary" size="md" onPress={() => { setProblem(null); setAdding(true); }} testID={`building-person-${b.id}`} />
          <Button title="Change" variant="secondary" size="md" onPress={onEdit} testID={`building-edit-${b.id}`} />
        </View>
      )}
    </Card>
  );
}

function Form({ building, onBack, onSaved }: { building: Building | null; onBack: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState<BuildingForm>(building ? formOf(building) : EMPTY), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof BuildingForm) => (v: string) => setF((was) => ({ ...was, [key]: v }));
  const badZip = f.zip !== "" && !/^\d{5}$/.test(f.zip.trim()), badUnits = f.units.trim() !== "" && !/^\d{1,4}$/.test(f.units.trim());
  const ready = f.name.trim().length >= 2 && f.line1.trim().length >= 3 && f.city.trim().length >= 2 && /^\d{5}$/.test(f.zip.trim()) && !badUnits;
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const no = outcome(await saveBuilding(building?.id ?? null, f));
    setBusy(false);
    setProblem(no);
    if (!no) await onSaved();
  };
  return (
    <Screen scroll>
      <Header title={building ? building.name : "New building"} onBack={onBack} />
      <View testID="building-form">
        <Input label="Name" value={f.name} onChangeText={set("name")} maxLength={80} testID="building-name" />
        <Input label="Street address" value={f.line1} onChangeText={set("line1")} maxLength={120} testID="building-line1" />
        <Text variant="footnote" className="-mt-2 mb-4">Without a unit. Residents whose saved address matches are in this building.</Text>
        <Input label="City" value={f.city} onChangeText={set("city")} maxLength={60} testID="building-city" />
        <Input label="ZIP" value={f.zip} onChangeText={set("zip")} keyboardType="number-pad" maxLength={5} error={badZip ? "Use 5 numbers" : undefined} testID="building-zip" />
        <Input label="Units (optional)" value={f.units} onChangeText={set("units")} keyboardType="number-pad" maxLength={4} error={badUnits ? "Type a number, or leave it blank" : undefined} testID="building-units" />
        <Input label="Partner code (optional)" value={f.code} onChangeText={(v) => set("code")(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} maxLength={16} testID="building-code" />
        <Input label="For drivers (optional)" value={f.driverNote} onChangeText={set("driverNote")} maxLength={160} multiline placeholder="Like: check in at the valet" testID="building-note" />
        <Text variant="footnote" className="-mt-2 mb-4">It shows on every stop there.</Text>
        {building ? <SwitchRow on={f.active} label="On" detail="Off, the desk can't open it" onPress={() => setF((was) => ({ ...was, active: !was.active }))} testID="building-active" className="mb-4" /> : null}
        {problem ? <Text variant="body" className="text-danger mb-4" accessibilityRole="alert" testID="building-problem">{problem}</Text> : null}
        <Button title="Save" disabled={!ready} loading={busy} onPress={() => void save()} testID="building-save" />
      </View>
    </Screen>
  );
}
