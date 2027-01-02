import { bagName } from "@/lib/bagName";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, Input, Text } from "@rapidual/ui";
import type { BagRow } from "@rapidual/utils";
import { SwipeToConfirm } from "@/staff/components/SwipeToConfirm";
import { callSupport } from "@/lib/reach";
import { failure, success } from "@/staff/lib/haptics";
import { closeMissing, missingReturned, reportMissing, useMissing, type MissingBag } from "@/staff/store/missing";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";

/** One bag can't be found. Saying so lets the rest of the order go on. */
export function CantFindBag({ orderId, bags }: { orderId: string; bags: readonly BagRow[] }) {
  const on = useMissing((s) => s.on), known = useMissing((s) => s.bags), hydrate = useOps((s) => s.hydrate);
  const [open, setOpen] = useState(false), [picked, setPicked] = useState<string | null>(null), [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const could = bags.filter((b) => b.custody !== "tagged" && b.custody !== "out_for_delivery" && b.custody !== "delivered");
  const held = known.find((m) => m.orderId === orderId && m.held);
  // The ones nobody scanned in are the likely ones.
  const choices = could.some((b) => b.custody === "picked_up") ? could.filter((b) => b.custody === "picked_up") : could;
  const bag = choices.find((b) => b.id === picked) ?? (choices.length === 1 ? choices[0] : undefined);
  if (held) return <Text variant="body" className="mt-3" testID="missing-held">{`Bag ${held.seq} is missing, and it's the only one. The customer knows. Scan it here when it turns up.`}</Text>;
  if (could.length === 0) return null;
  if (!on) return <Button title="A bag is missing. Call us" variant="ghost" size="md" className="mt-3" testID="intake-call" onPress={callSupport} />;
  if (!open) return <Button title="Can't find a bag?" variant="ghost" size="md" className="mt-3" testID="missing-open" onPress={() => { setProblem(null); setOpen(true); }} />;
  const send = async () => {
    if (!bag) return;
    setBusy(true);
    const no = await reportMissing(bag.id, note);
    setBusy(false);
    setProblem(no);
    if (no) { failure(); return; }
    success(); setOpen(false); setPicked(null); setNote("");
    await hydrate();
  };
  return (
    <View className="mt-5" testID="missing-form">
      <Text variant="headline">Which bag is missing?</Text>
      <Text variant="body" className="mt-1">Look in the driver&apos;s car and on the bench first.</Text>
      <View className="flex-row flex-wrap mt-3" style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Which bag is missing">
        {choices.map((b) => (
          <Pressable key={b.id} testID={`missing-bag-${b.seq}`} onPress={() => setPicked(b.id)} accessibilityRole="radio" accessibilityState={{ selected: bag?.id === b.id }} accessibilityLabel={`Bag ${b.seq}, ${bagName(b)}`} className={`justify-center rounded-2xl px-4 active:opacity-80 ${bag?.id === b.id ? "bg-primary" : "bg-navy-600"}`} style={{ minHeight: 48, maxWidth: "100%" }}>
            <Text variant="body" style={{ fontWeight: "600", ...(bag?.id === b.id ? { color: colors.onPrimary } : {}) }}>{`Bag ${b.seq}`}</Text>
          </Pressable>
        ))}
      </View>
      {bag ? (
        <View className="mt-4">
          <Input label="Where did you look? (optional)" value={note} onChangeText={setNote} maxLength={300} multiline testID="missing-note" />
          <Text variant="caption" className="mb-3">{bags.length > 1 ? "The rest of the order goes on without it. We'll tell the customer and Ops." : "It's the only bag, so the order waits. We'll tell the customer and Ops."}</Text>
          <SwipeToConfirm testID="missing-confirm" label={`Swipe: bag ${bag.seq} is missing`} busy={busy} onConfirm={() => void send()} />
        </View>
      ) : null}
      <Button title="Never mind" variant="ghost" size="md" className="mt-2" testID="missing-cancel" disabled={busy} onPress={() => setOpen(false)} />
      {problem ? <Text accessibilityRole="alert" testID="missing-problem" className="text-danger mt-2">{problem}</Text> : null}
    </View>
  );
}

/** Every bag someone is still looking for, and every one found too late that isn't home yet. */
export function MissingBags({ orderId, onChange }: { orderId?: string; onChange?: () => void }) {
  const all = useMissing((s) => s.bags), bags = orderId ? all.filter((m) => m.orderId === orderId) : all;
  if (bags.length === 0) return null;
  return (
    <View testID="missing-list">
      <Text variant="heading" accessibilityRole="header" className={orderId ? "mb-3" : "mt-6 mb-3"}>{bags.length === 1 ? "1 missing bag" : `${bags.length} missing bags`}</Text>
      {bags.map((m) => <OneMissing key={m.id} bag={m} onChange={onChange} />)}
    </View>
  );
}

function OneMissing({ bag: m, onChange }: { bag: MissingBag; onChange?: () => void }) {
  const hydrate = useOps((s) => s.hydrate);
  const [busy, setBusy] = useState(false), [losing, setLosing] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const run = async (work: Promise<string | null>) => {
    setBusy(true);
    const no = await work;
    setBusy(false);
    setProblem(no);
    if (no) { failure(); return; }
    success();
    await hydrate();
    onChange?.();
  };
  const who = m.name ?? "the customer", paid = m.paidBags !== null ? ` They paid for ${m.paidBags}.` : "";
  return (
    <Card className="mb-3" testID={`missing-${m.id}`}>
      <View className="flex-row items-start">
        <Ionicons name={m.late ? "checkmark-circle" : "help-circle"} size={22} color={m.late ? colors.success : colors.danger} style={{ marginTop: 2 }} />
        <View className="flex-1 ml-3">
          <Text variant="headline">{`${m.late ? "Found: bag" : "Bag"} ${m.seq} of ${m.of}, ${m.name ?? "Laundry order"}`}</Text>
          <Text variant="caption" className="mt-0.5">{`${m.tag} · ${momentLabel(m.at)}`}</Text>
          <Text variant="body" className="mt-2">{m.late ? `The rest already went back. Wash this one, then get it to ${who}. They know it's coming, and it's free.` : m.held ? `It's the only bag, so the order is waiting. We told ${who}.${paid}` : `The rest went ahead. We told ${who}.${paid}`}</Text>
          {m.phone ? <Text variant="caption" className="mt-1" selectable>{m.phone}</Text> : null}
          {m.note ? <Text variant="body" className="mt-1">{`“${m.note}”`}</Text> : null}
        </View>
      </View>
      {m.late ? <Button title={`${m.name ? m.name.split(" ")[0] : "The customer"} has it`} size="md" className="mt-4" loading={busy} testID="missing-returned" onPress={() => void run(missingReturned(m.id))} />
        : losing ? (
          <View className="mt-4">
            <Text variant="body" className="mb-3">{`We'll tell ${who} it's lost, and that we'll call.${m.held && m.paidBags === null ? " The order is canceled. Nothing was charged." : paid ? `${paid} Ops decides on a refund.` : ""}`}</Text>
            <SwipeToConfirm testID="missing-lost-confirm" label="Swipe: it's lost" busy={busy} onConfirm={() => void run(closeMissing(m.id, false))} />
            <Button title="Keep looking" variant="ghost" size="md" className="mt-2" disabled={busy} testID="missing-keep" onPress={() => setLosing(false)} />
          </View>
        ) : (
          <View className="flex-row flex-wrap mt-4" style={{ gap: 8 }}>
            <Button title="Found it" size="md" loading={busy} testID="missing-found" onPress={() => void run(closeMissing(m.id, true))} />
            <Button title="It's lost" size="md" variant="ghost" disabled={busy} testID="missing-lost" onPress={() => { setProblem(null); setLosing(true); }} />
          </View>
        )}
      {problem ? <Text accessibilityRole="alert" className="text-danger mt-2" testID="missing-problem">{problem}</Text> : null}
    </Card>
  );
}
