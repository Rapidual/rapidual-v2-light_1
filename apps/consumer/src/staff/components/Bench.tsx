import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { clockLabel } from "@rapidual/shared";
import { Button, Input, Text, useLargeText } from "@rapidual/ui";
import { outcome } from "@/lib/haptics";
import { dayWord } from "@/sameday/words";
import { cameraBlocked, capturePhoto, NO_CAMERA } from "@/staff/lib/photos";
import { PROBLEMS, flagOrder, useBenchOrder, type Problem } from "@/staff/store/bench";
import { colors } from "@/staff/theme/tokens";

const STAGES = ["Received", "Washing", "Ready to go back"] as const;
/** Where the order is, in the three words Ops uses too. */
export function BenchStages({ at }: { at: 0 | 1 | 2 }) {
  const large = useLargeText();
  return (
    <View testID="bench-stages" accessible accessibilityLabel={`${STAGES[at]}. Step ${at + 1} of 3`} className={large ? "mt-3" : "mt-3 flex-row"} style={{ gap: 8 }}>
      {STAGES.map((s, i) => (
        <View key={s} className={large ? "" : "flex-1"}>
          <View className={`h-1.5 rounded-full ${i <= at ? "bg-primary" : "bg-navy-600"}`} />
          <Text variant="footnote" className={`mt-1 ${i === at ? "text-ink" : ""}`} style={i === at ? { fontWeight: "600" } : undefined}>{s}</Text>
        </View>
      ))}
    </View>
  );
}

/** How this customer likes it, big enough to read from the machine. What isn't the usual stands out. */
export function CareChoices({ orderId }: { orderId: string }) {
  const o = useBenchOrder(orderId);
  if (!o) return null;
  const choices = [
    { icon: "flask", label: o.noScent ? "No scent" : "Regular soap", own: o.noScent },
    { icon: "water", label: o.cold ? "Cold wash" : "Warm wash", own: o.cold },
    { icon: "shirt", label: o.hangDry ? "Hang dry" : "Tumble dry", own: o.hangDry },
  ] as const;
  return (
    <View className="mt-4" testID="bench-care" accessible accessibilityLabel={`Wash it like this. ${choices.map((c) => c.label).join(", ")}. ${o.note ?? ""}`}>
      <View className="flex-row flex-wrap" style={{ gap: 8 }}>
        {choices.map((c) => (
          <View key={c.icon} className={`flex-row items-center rounded-2xl px-4 py-3 ${c.own ? "bg-primary" : "bg-navy-600"}`} style={{ maxWidth: "100%" }}>
            <Ionicons name={c.icon} size={20} color={c.own ? colors.onPrimary : colors.ink} />
            <Text variant="headline" className="ml-2" style={{ flexShrink: 1, ...(c.own ? { color: colors.onPrimary } : {}) }}>{c.label}</Text>
          </View>
        ))}
      </View>
      {o.note ? <Text variant="body" className="mt-3">{o.note}</Text> : null}
    </View>
  );
}

/** Pick what's wrong, take the photo, and Ops has it. */
export function FlagProblem({ orderId }: { orderId: string }) {
  const o = useBenchOrder(orderId);
  const [kind, setKind] = useState<Problem | null>(null), [note, setNote] = useState(""), [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  if (!o) return null;
  const close = () => { setKind(null); setNote(""); setPhoto(null); };
  const send = async (withPhoto: string | null) => {
    if (!kind || busy) return;
    setBusy(true);
    const problem = outcome(await flagOrder(orderId, kind, note, withPhoto));
    setBusy(false);
    setSaid(problem ? { text: problem, bad: true } : { text: "Ops has it.", bad: false });
    if (!problem) close();
  };
  const shoot = async () => {
    const uri = await capturePhoto().catch(() => null);
    if (uri) setPhoto(uri);
    else if (await cameraBlocked()) setSaid({ text: NO_CAMERA, bad: true });
  };
  return (
    <View className="mt-5" testID="bench-flags">
      {o.flags.map((f) => (
        <View key={f.id} className="flex-row items-start mb-2" accessible accessibilityLabel={`${PROBLEMS.find((p) => p.key === f.kind)?.label}. ${f.note ?? ""} ${f.resolved ? "Ops answered" : "Ops is on it"}`}>
          <Ionicons name={f.resolved ? "checkmark-circle" : "flag"} size={18} color={f.resolved ? colors.success : colors.danger} style={{ marginTop: 2 }} />
          <Text variant="body" className="ml-2 flex-1">{[PROBLEMS.find((p) => p.key === f.kind)?.label, f.note, f.resolved ? "Ops answered" : "Ops is on it"].filter(Boolean).join(". ")}</Text>
        </View>
      ))}
      <Text variant="headline" className={o.flags.length > 0 ? "mt-3 mb-2" : "mb-2"}>{o.flags.length > 0 ? "Anything else wrong?" : "Something wrong?"}</Text>
      <View className="flex-row flex-wrap" style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="What's wrong">
        {PROBLEMS.map((p) => (
          <Pressable key={p.key} testID={`flag-${p.key}`} onPress={() => { setSaid(null); setKind(kind === p.key ? null : p.key); }} accessibilityRole="radio" accessibilityState={{ selected: kind === p.key }} accessibilityLabel={p.label} className={`justify-center rounded-2xl px-4 active:opacity-80 ${kind === p.key ? "bg-primary" : "bg-navy-600"}`} style={{ minHeight: 48, maxWidth: "100%" }}>
            <Text variant="body" style={{ fontWeight: "600", ...(kind === p.key ? { color: colors.onPrimary } : {}) }}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
      {kind ? (
        <View className="mt-4">
          {photo ? <Image source={{ uri: photo }} accessibilityLabel="The photo you took" resizeMode="cover" className="w-full rounded-2xl mb-3 bg-navy-600" style={{ height: 200 }} /> : null}
          <Input label="Note (optional)" value={note} onChangeText={setNote} maxLength={300} multiline testID="flag-note" />
          {photo ? <Button title="Send to Ops" loading={busy} onPress={() => void send(photo)} testID="flag-send" /> : <Button title="Take a photo" disabled={busy} onPress={() => void shoot()} testID="flag-photo" />}
          <Button title={photo ? "Take it again" : "Send without a photo"} variant="ghost" className="mt-2" loading={!photo && busy} disabled={busy} onPress={() => void (photo ? shoot() : send(null))} testID={photo ? "flag-photo-again" : "flag-send-plain"} />
        </View>
      ) : null}
      {said ? <Text variant="body" accessibilityRole="alert" testID="flag-said" className={`mt-3 ${said.bad ? "text-danger" : ""}`}>{said.text}</Text> : null}
    </View>
  );
}

/** "Ready since 2:10 PM. Goes back Monday with Dana." */
export function ReadyLine({ orderId }: { orderId: string }) {
  const o = useBenchOrder(orderId);
  if (!o?.readyAt) return null;
  return <Text variant="body" className="mt-3" testID="bench-ready">{`Ready since ${clockLabel(o.readyAt)}. ${o.goesBack ? `Goes back ${dayWord(o.goesBack)}${o.driver ? ` with ${o.driver}` : ", and Ops is picking a driver"}.` : "Ops can see it."}`}</Text>;
}
