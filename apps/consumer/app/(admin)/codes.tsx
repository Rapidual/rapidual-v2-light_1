import { useCallback, useState } from "react";
import { Share, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { addDays, dayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, StatusChip, SwitchRow, Text } from "@rapidual/ui";
import { changeCode, deliveryWords, exportCodes, fetchCodes, inviteWords, KINDS, makeCode, offWords, wholeTyped, type CodeBoard, type CodeKind, type CodeState, type PartnerCode } from "@/admin/codes";
import { DASH, Figure, Figures } from "@/admin/parts";
import { centsTyped } from "@/admin/pay/data";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { ocToday } from "@/staff/lib/ocDate";
import { formatUsd } from "@/staff/lib/money";

const STATE: Record<CodeState, { label: string; tone: "primary" | "neutral" }> = { on: { label: "On", tone: "primary" }, stopped: { label: "Stopped", tone: "neutral" }, ended: { label: "Ended", tone: "neutral" }, full: { label: "Used up", tone: "neutral" } };
const LASTS = [{ key: "none", label: "No end" }, { key: "30", label: "30 days" }, { key: "90", label: "90 days" }, { key: "365", label: "1 year" }] as const;

const DELIVERY = [{ key: "0", label: "Usual price" }, { key: "50", label: "Half off" }, { key: "100", label: "Free" }] as const;

/** Admin: codes for buildings, concierges, and campaigns, and what each new customer from one cost. */
export default function Codes() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [got, setGot] = useState<CodeBoard | "old" | null | undefined>(undefined);
  const [making, setMaking] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => { const found = await fetchCodes(); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Partner codes" onBack={goBack} />
      {got === "old" ? <EmptyState testID="codes-old" title="The server doesn't have this yet" body="Apply migration 0131 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="the codes" testID="codes" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  if (making) return <NewCodeForm onBack={() => setMaking(false)} onMade={async () => { setMaking(false); await load(); }} />;
  const sum = (of: (c: PartnerCode) => number) => got.codes.reduce((n, c) => n + of(c), 0);
  const people = sum((c) => c.newCustomers), spent = sum((c) => c.paidToThem) + sum((c) => c.offCents);
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Partner codes" onBack={goBack} />
      <View testID="codes-screen">
        {got.on ? null : <Text variant="body" className="mb-4" testID="codes-off">Partner codes are off, so no code here works for customers yet.</Text>}
        {got.codes.length > 0 ? (
          <Card elevated className="mb-4">
            <Figures>
              <Figure label="New customers" value={String(people)} testID="codes-new" />
              <Figure label="Discounts and partner pay" value={formatUsd(spent)} />
            </Figures>
            <Text variant="footnote" className="mt-3">Counted once an order is paid.</Text>
          </Card>
        ) : null}
        {got.codes.length === 0 ? <EmptyState testID="codes-none" title="No codes yet" body="Make one for a building or a front desk. You'll see who came from it, and what each one cost." action={{ label: "Make a code", onPress: () => setMaking(true), testID: "codes-make" }} /> : (
          <>
            <Button title="Make a code" className="mb-4" onPress={() => setMaking(true)} testID="codes-make" />
            {got.codes.map((c) => <CodeCard key={c.code} c={c} onDone={load} />)}
            <Button title="Export file" variant="secondary" onPress={() => void exportCodes(got.codes, ocToday()).then(setProblem)} testID="codes-export" />
          </>
        )}
        {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{problem}</Text> : null}
      </View>
    </Screen>
  );
}

function CodeCard({ c, onDone }: { c: PartnerCode; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const [max, setMax] = useState(c.max === null ? "" : String(c.max)), [paid, setPaid] = useState((c.paidToThem / 100).toFixed(2));
  const limit = wholeTyped(max), cents = dollars(paid);
  const save = async (active: boolean) => {
    if (busy || limit === "bad" || cents === null) return;
    setBusy(true);
    const no = outcome(await changeCode(c.code, { active, max: limit, ends: c.ends, paidToThem: cents }));
    setBusy(false);
    setProblem(no);
    if (!no) { setOpen(false); await onDone(); }
  };
  const terms = [offWords(c), c.delivery > 0 ? deliveryWords(c.delivery) : null, c.firstOnly ? "first pickup only" : "once each", c.max === null ? null : `${c.max} at most`, c.ends ? `last day ${dayLabel(c.ends)}` : null].filter(Boolean).join(", ");
  return (
    <Card className="mb-4" testID={`code-${c.code}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2">{c.code}</Text>
        <StatusChip label={STATE[c.state].label} tone={STATE[c.state].tone} />
      </View>
      <Text variant="body" className="mt-1">{`${c.partner}, ${KINDS.find((k) => k.key === c.kind)!.label.toLowerCase()}`}</Text>
      <Text variant="footnote" className="mt-1">{terms}</Text>
      <View className="mt-4"><Figures>
        <Figure label="New customers" value={String(c.newCustomers)} note={c.cameBack > 0 ? `${c.cameBack} came back` : undefined} testID={`code-new-${c.code}`} />
        <Figure label="Cost for each" value={c.costEach === null ? DASH : formatUsd(c.costEach)} testID={`code-cost-${c.code}`} />
        <Figure label="Taken off" value={formatUsd(c.offCents)} note={`${c.paid} paid ${c.paid === 1 ? "order" : "orders"}`} />
        <Figure label="Charged" value={formatUsd(c.chargedCents)} note={c.refundedCents > 0 ? `${formatUsd(c.refundedCents)} refunded` : undefined} />
      </Figures></View>
      {c.delivery > 0 ? <Text variant="footnote" className="mt-3" testID={`code-store-${c.code}`}>{`${c.storeOrders} paid store ${c.storeOrders === 1 ? "order" : "orders"}, ${formatUsd(c.storeOffCents)} off delivery`}</Text> : null}
      {c.uses > c.paid ? <Text variant="footnote" className="mt-3">{`${c.uses - c.paid} more booked, not paid yet`}</Text> : null}
      {c.unmatched > 0 ? <Text variant="body" className="text-danger mt-3" testID={`code-unmatched-${c.code}`}>{`${c.unmatched} paid ${c.unmatched === 1 ? "order doesn't" : "orders don't"} match what Stripe charged. Look before you pay anyone for ${c.unmatched === 1 ? "it" : "them"}.`}</Text> : c.paid > 0 ? <Text variant="footnote" className="mt-3">Every paid order matches what Stripe charged.</Text> : null}
      {open ? (
        <View className="mt-4">
          <Input label="How many people can use it" value={max} onChangeText={setMax} keyboardType="number-pad" placeholder="No limit" error={limit === "bad" ? "Type a number, or leave it blank" : undefined} testID="code-max" />
          <Input label={`What we've paid ${c.partner}`} value={paid} onChangeText={setPaid} keyboardType="decimal-pad" error={cents === null ? "Type an amount, like 100.00" : undefined} testID="code-paid" />
          <Text variant="footnote" className="-mt-2 mb-4">Counted in the cost for each new customer. The app doesn't pay them.</Text>
          <Button title="Save" loading={busy} disabled={limit === "bad" || cents === null} onPress={() => void save(c.active)} testID="code-save" />
          <Button title={c.active ? "Stop this code" : "Turn it back on"} variant="secondary" className="mt-3" loading={busy} onPress={() => void save(!c.active)} testID="code-stop" />
          {c.active ? <Text variant="footnote" className="mt-2">Anyone who already booked with it keeps their price.</Text> : null}
        </View>
      ) : (
        <View className="flex-row flex-wrap mt-4" style={{ gap: 8 }}>
          <Button title="Change" variant="secondary" size="md" onPress={() => setOpen(true)} testID={`code-change-${c.code}`} />
          {c.state === "on" ? <Button title="Share it" variant="secondary" size="md" onPress={() => void Share.share({ message: inviteWords(c) }).catch(() => undefined)} testID={`code-share-${c.code}`} /> : null}
        </View>
      )}
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="code-problem">{problem}</Text> : null}
    </Card>
  );
}
/** What we've paid someone can be more than the $999 a price box takes. */
function dollars(typed: string): number | null {
  const m = /^\$?(\d{1,5})(?:\.(\d{1,2}))?$/.exec(typed.trim().replace(/,/g, ""));
  return typed.trim() === "" ? 0 : m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
}

function NewCodeForm({ onBack, onMade }: { onBack: () => void; onMade: () => Promise<void> }) {
  const [code, setCode] = useState(""), [partner, setPartner] = useState(""), [kind, setKind] = useState<CodeKind>("building");
  const [how, setHow] = useState<"percent" | "cents">("percent"), [amount, setAmount] = useState(""), [first, setFirst] = useState(true);
  const [delivery, setDelivery] = useState<(typeof DELIVERY)[number]["key"]>("0");
  const [max, setMax] = useState(""), [lasts, setLasts] = useState<(typeof LASTS)[number]["key"]>("90");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const percent = how === "percent" && /^\d{1,2}$/.test(amount.trim()) ? Number(amount.trim()) : null, cents = how === "cents" ? centsTyped(amount) : null;
  const badAmount = amount !== "" && (how === "percent" ? percent === null || percent < 5 || percent > 50 : cents === null || cents < 100 || cents > 2500);
  const limit = wholeTyped(max), badCode = code !== "" && !/^[A-Z0-9]{3,16}$/.test(code);
  const ends = lasts === "none" ? null : addDays(ocToday(), Number(lasts));
  const ready = code !== "" && !badCode && partner.trim().length >= 2 && amount !== "" && !badAmount && limit !== "bad";
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const no = outcome(await makeCode({ code, partner: partner.trim(), kind, percent, cents, firstOnly: first, max: limit, ends, delivery: Number(delivery) }));
    setBusy(false);
    setProblem(no);
    if (!no) await onMade();
  };
  return (
    <Screen scroll>
      <Header title="New code" onBack={onBack} />
      <View testID="code-form">
        <Text variant="label" className="mb-2">Who it's for</Text>
        <Pills label="Who it's for" testID="code-kind" options={KINDS} selected={kind} onSelect={(k) => setKind(k as CodeKind)} className="mb-4" />
        <Input label="Name" value={partner} onChangeText={setPartner} maxLength={80} placeholder="The building or the person" testID="code-partner" />
        <Input label="Code" value={code} onChangeText={(v) => setCode(v.toUpperCase().replace(/\s/g, ""))} autoCapitalize="characters" autoCorrect={false} maxLength={16} placeholder="Short, and easy to say" error={badCode ? "Use 3 to 16 letters and numbers" : undefined} testID="code-word" />
        <Text variant="label" className="mt-2 mb-2">Takes off</Text>
        <Pills label="Takes off" testID="code-how" options={[{ key: "percent", label: "A percent" }, { key: "cents", label: "An amount" }]} selected={how} onSelect={(k) => { setHow(k as typeof how); setAmount(""); }} className="mb-3" />
        <Input label={how === "percent" ? "Percent" : "Dollars"} value={amount} onChangeText={setAmount} keyboardType={how === "percent" ? "number-pad" : "decimal-pad"} maxLength={6} placeholder={how === "percent" ? "5 to 50" : "1.00 to 25.00"} error={badAmount ? (how === "percent" ? "Use 5 to 50" : "Use 1.00 to 25.00") : undefined} testID="code-amount" />
        <Text variant="footnote" className="-mt-2 mb-4">Off the bags only. You can't change it later.</Text>
        <Text variant="label" className="mt-2 mb-2">Store delivery</Text>
        <Pills label="Store delivery" testID="code-delivery" options={DELIVERY} selected={delivery} onSelect={(k) => setDelivery(k as typeof delivery)} className="mb-4" />
        <SwitchRow on={first} label="First pickup only" detail="Off, anyone can use it once. The same goes for a store order." onPress={() => setFirst((v) => !v)} testID="code-first" className="mb-3" />
        <Input label="How many people can use it" value={max} onChangeText={setMax} keyboardType="number-pad" placeholder="No limit" error={limit === "bad" ? "Type a number, or leave it blank" : undefined} testID="code-max" />
        <Text variant="label" className="mt-2 mb-2">Works for</Text>
        <Pills label="Works for" testID="code-lasts" options={LASTS} selected={lasts} onSelect={(k) => setLasts(k as typeof lasts)} />
        {ends ? <Text variant="footnote" className="mt-2">{`Last day ${dayLabel(ends)}`}</Text> : null}
        {problem ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="code-problem">{problem}</Text> : null}
        <Button title="Make the code" className="mt-6" disabled={!ready} loading={busy} onPress={() => void save()} testID="code-create" />
      </View>
    </Screen>
  );
}
