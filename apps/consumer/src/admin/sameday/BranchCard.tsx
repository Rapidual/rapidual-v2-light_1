import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { readHours, shortDayLabel, type BranchHours } from "@rapidual/shared";
import { Badge, Button, Card, Input, Text, useTheme } from "@rapidual/ui";
import { showPhone } from "@/lib/driverApplication";
import { outcome } from "@/lib/haptics";
import { Problem } from "@/partner/parts";
import { checkBranch, confirmBranch, editBranch, type AdminBranch, type Check, type Placed } from "./data";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (t: string) => { const [h = 0, m = 0] = t.split(":").map(Number); return h === 23 && m === 59 ? "midnight" : `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };
/** "Mon to Sat 8 AM to 10 PM", days alike put together. */
export function hoursLines(hours: readonly BranchHours[]): string[] {
  if (hours.length === 0) return [];
  const runs: { from: number; to: number; words: string }[] = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const h = hours.find((x) => x.weekday === d), words = !h ? "closed" : h.opens === "00:00" && h.closes === "23:59" ? "open all day" : `${clock(h.opens)} to ${clock(h.closes)}`, last = runs.at(-1);
    if (last && last.words === words) last.to = d; else runs.push({ from: d, to: d, words });
  }
  return runs.map((r) => `${r.from === r.to ? DAY[r.from] : r.from === 1 && r.to === 0 ? "Every day" : `${DAY[r.from]} to ${DAY[r.to]}`} ${r.words}`);
}
const CHECKS: readonly { key: Check; label: string }[] = [{ key: "place", label: "Address" }, { key: "hours", label: "Hours" }, { key: "pickup", label: "Where the driver picks up" }];

/** What to do about its spot on the map. Only a person's tick lets a driver go there. */
const PLACED: Record<Placed, string> = { both: "Two maps agree on the spot.", map: "One map has it. The other doesn't know this address. Look before you tick it.", address: "Only the street address is matched, so it can be a door or two off. Look before you tick it.", store: "From the store's own page. Look before you tick it.", search: "We looked this address up. Look before you tick it." };

/** One branch, as a short checklist. All three ticked, then one tap to use it. */
export function BranchCard({ branch: b, name, onChange }: { branch: AdminBranch; /** Its retailer, in a list of several. */ name?: string; onChange: () => Promise<void> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const act = async (key: string, what: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(key);
    const problem = outcome(await what());
    setError(problem);
    if (!problem) { setEditing(false); await onChange(); }
    setBusy(null);
  };
  const done = CHECKS.every((c) => b.checked[c.key]), lines = hoursLines(b.hours);
  const says: Record<Check, string> = { place: `${b.line1}, ${b.city} ${b.zip}`, hours: lines.join("\n") || "No hours yet", pickup: b.pickup ?? "Not said yet" };
  return (
    <Card className="mb-3" testID={`branch-${b.id}`}>
      <Badge label={b.live ? "In use" : done ? "Ready to use" : "To check"} tone={b.live ? "success" : done ? "navy" : "warning"} />
      <Text variant="headline" className="mt-2">{name ? `${name}, ${b.city}` : b.city}</Text>
      {b.phone ? <Text variant="footnote">{showPhone(b.phone)}</Text> : null}
      {CHECKS.map((c) => {
        const on = b.checked[c.key];
        return (
          <Pressable key={c.key} onPress={() => void act(c.key, () => checkBranch(b.id, c.key, !on))} accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(on), busy: busy === c.key }} accessibilityLabel={`${c.label}. ${says[c.key]}`} testID={`check-${c.key}-${b.id}`} className="flex-row items-start py-3 border-t border-line mt-2 active:opacity-70" style={{ minHeight: 56 }}>
            <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={26} color={on ? colors.primary : colors.ink3} />
            <View className="flex-1 ml-3">
              <Text variant="label">{on ? `${c.label}, checked ${shortDayLabel(on)}` : c.label}</Text>
              <Text variant="body" className="mt-0.5">{says[c.key]}</Text>
              {c.key === "place" && !on ? <Text variant="footnote" className="mt-1" testID={`branch-placed-${b.id}`}>{b.placed ? PLACED[b.placed] : "Nobody has said how we know this spot. Look before you tick it."}</Text> : null}
            </View>
          </Pressable>
        );
      })}
      <Problem message={error} testID="branch-error" />
      {editing ? <Edit branch={b} busy={busy === "edit"} onBack={() => setEditing(false)} onSave={(change) => void act("edit", () => editBranch(b.id, change))} onProblem={setError} /> : (
        <View className="flex-row flex-wrap mt-1" style={{ gap: 8 }}>
          {b.source ? <Button title="Store page" size="md" variant="secondary" onPress={() => { Linking.openURL(b.source!).catch(() => undefined); }} testID={`branch-page-${b.id}`} /> : null}
          <Button title="Map" size="md" variant="secondary" onPress={() => { Linking.openURL(`https://maps.apple.com/?ll=${b.lat},${b.lng}&q=${encodeURIComponent(b.line1)}`).catch(() => undefined); }} testID={`branch-map-${b.id}`} />
          <Button title="Change" size="md" variant="ghost" onPress={() => { setError(null); setEditing(true); }} testID={`branch-edit-${b.id}`} />
        </View>
      )}
      {b.live ? <Button title="Stop using it" size="md" variant="ghost" className="mt-2" loading={busy === "use"} onPress={() => void act("use", () => confirmBranch(b.id, false))} testID={`branch-stop-${b.id}`} />
        : done && !editing ? <Button title="Use this branch" size="md" className="mt-2" loading={busy === "use"} onPress={() => void act("use", () => confirmBranch(b.id, true))} testID={`branch-confirm-${b.id}`} /> : null}
    </Card>
  );
}

const typed = (hours: readonly BranchHours[], day: number) => { const h = hours.find((x) => x.weekday === day); return h ? `${h.opens}-${h.closes}` : hours.length ? "closed" : ""; };
/** Copied from the store's own page. Saving counts as checking. */
function Edit({ branch: b, busy, onSave, onBack, onProblem }: { branch: AdminBranch; busy: boolean; onSave: (change: { hours?: BranchHours[]; pickup?: string }) => void; onBack: () => void; onProblem: (p: string | null) => void }) {
  const [days, setDays] = useState(() => DAY.map((_, d) => typed(b.hours, d)));
  const [pickup, setPickup] = useState(b.pickup ?? "");
  const weekday = days[1]!, alike = days.slice(1, 6).every((d) => d === weekday);
  const [split, setSplit] = useState(!alike);
  const set = (list: readonly number[], v: string) => setDays((was) => was.map((d, i) => (list.includes(i) ? v : d)));
  const save = () => {
    const read = days.map((d, weekday_) => ({ weekday: weekday_, at: readHours(d) })), bad = read.findIndex((r) => r.at === undefined);
    if (bad >= 0) { onProblem(`${DAY[bad]} needs hours like 8:00-22:00, or closed.`); return; }
    onProblem(null);
    onSave({ hours: read.flatMap((r) => (r.at ? [{ weekday: r.weekday, ...r.at }] : [])), pickup: pickup.trim() || undefined });
  };
  const field = (label: string, list: readonly number[], id: string) => <Input key={id} label={label} value={days[list[0]!]!} onChangeText={(v) => set(list, v)} placeholder="8:00-22:00" autoCorrect={false} autoCapitalize="none" testID={`hours-${id}`} />;
  return (
    <View className="mt-3" testID="branch-form">
      {split ? [1, 2, 3, 4, 5].map((d) => field(DAY[d]!, [d], String(d))) : field("Mon to Fri", [1, 2, 3, 4, 5], "week")}
      {split ? null : <Button title="Weekdays differ" size="md" variant="ghost" onPress={() => setSplit(true)} testID="hours-split" />}
      {field("Sat", [6], "6")}{field("Sun", [0], "0")}
      <Input label="Where the driver picks up" value={pickup} onChangeText={setPickup} maxLength={300} multiline testID="branch-pickup" />
      <Button title="Save. I checked these" size="md" loading={busy} onPress={save} testID="branch-save" />
      <Button title="Go back" size="md" variant="ghost" className="mt-1" disabled={busy} onPress={onBack} testID="branch-back" />
    </View>
  );
}
