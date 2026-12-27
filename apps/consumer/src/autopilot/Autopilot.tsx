import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { dayLabel, weekdayLabel, weekdayName, type Address } from "@rapidual/shared";
import { bagSubtotalCents } from "@rapidual/utils";
import { Button, Card, EmptyState, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { Choice } from "@/components/OrderRows";
import { LoadState } from "@/components/LoadState";
import { canBookAddress } from "@/components/booking/model";
import { BagStepper } from "@/components/order/BagStepper";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchAddresses } from "@/lib/addresses";
import { outcome } from "@/lib/haptics";
import { fetchPickupSlots, type PickupSlot } from "@/lib/pickupDays";
import { listSavedCards, type StripeCard } from "@/lib/savedCards";
import { Header, money } from "@/sameday/parts";
import { fetchAutopilot, pausePlan, savePlan, skipWeek, stopPlan, type Autopilot, type Coming, type Plan } from "./data";

const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
const cardName = (c: StripeCard | undefined) => (c ? `${c.brand} ending ${c.last4}` : "your card");

/** The same pickup every week, booked for them. */
export function AutopilotScreen() {
  const goBack = useGoBack("/(tabs)/profile");
  const [got, setGot] = useState<Autopilot | "error" | null>(null);
  const [cards, setCards] = useState<StripeCard[] | null>(null);
  const [editing, setEditing] = useState(false);
  const load = useCallback(async () => {
    const [found, saved] = await Promise.all([fetchAutopilot(), listSavedCards()]);
    setGot((was) => found ?? (was && was !== "error" ? was : "error"));
    if (saved.ok) setCards(saved.cards);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const ready = got !== null && got !== "error";
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Weekly pickups" onBack={() => (editing ? setEditing(false) : goBack())} />
      {!ready ? <LoadState status={got === "error" ? "error" : "loading"} what="your weekly pickups" testID="autopilot" onRetry={() => { setGot(null); void load(); }} />
        : got.plan && !editing ? <Running data={got} plan={got.plan} cards={cards} onChange={load} onEdit={() => setEditing(true)} />
          : <Setup was={got.plan} cards={cards} onSaved={async () => { await load(); setEditing(false); }} />}
    </Screen>
  );
}

const STATE: Record<Coming["state"], string> = { planned: "We'll book it two days before", booked: "Booked", skipped: "Skipped", failed: "Not booked" };

function Running({ data, plan, cards, onChange, onEdit }: { data: Autopilot; plan: Plan; cards: StripeCard[] | null; onChange: () => Promise<void>; onEdit: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [asking, setAsking] = useState<"pause" | "stop" | null>(null);
  const act = async (id: string, run: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(id);
    const no = outcome(await run());
    setProblem(no);
    if (!no) { setAsking(null); await onChange(); }
    setBusy(null);
  };
  const card = cards?.find((c) => c.id === plan.card);
  return (
    <View testID="autopilot-running">
      <Card elevated>
        <Text variant="title2">{plan.pausedUntil ? `Paused until ${dayLabel(plan.pausedUntil)}` : `Every ${weekdayName(plan.weekday)}${plan.time ? `, ${plan.time}` : ""}`}</Text>
        <Text variant="body" className="mt-1">{`${bagWord(plan.bags)} from ${plan.address}`}</Text>
        {cards && !card ? <Text variant="body" className="mt-3" testID="autopilot-no-card">The card for this isn't saved anymore. Choose another so your pickups can go on.</Text> : <Text variant="body" className="mt-1">{`${cardName(card)}, charged after we count the bags`}</Text>}
        {plan.pausedUntil ? <Button title="Start again now" className="mt-4" loading={busy === "resume"} onPress={() => void act("resume", () => pausePlan(null))} testID="autopilot-resume" /> : null}
        <Button title="Change it" variant="secondary" className="mt-4" onPress={onEdit} testID="autopilot-edit" />
      </Card>
      {problem ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="autopilot-problem">{problem}</Text> : null}
      <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Coming up</Text>
      {data.next.length === 0 ? <Text variant="body">No open days on this plan right now. Change it to pick another time.</Text> : data.next.map((n) => (
        <Card key={n.day} className="mb-3" testID={`autopilot-${n.day}`}>
          <Text variant="headline">{dayLabel(n.day)}</Text>
          <Text variant="body" className="mt-1">{n.state === "failed" ? n.problem ?? STATE.failed : `${n.label}. ${STATE[n.state]}`}</Text>
          {n.state === "failed" ? <Button title="Book it yourself" variant="secondary" size="md" className="mt-3" onPress={() => router.push({ pathname: "/schedule", params: { bags: String(plan.bags) } })} testID={`autopilot-book-${n.day}`} />
            : <Button title={n.state === "skipped" ? "Put it back" : "Skip this one"} variant="secondary" size="md" className="mt-3" loading={busy === n.day} disabled={busy !== null} onPress={() => void act(n.day, () => skipWeek(n.day, n.state !== "skipped"))} testID={`autopilot-skip-${n.day}`} />}
        </Card>
      ))}
      <View className="mt-3">
        {plan.pausedUntil || asking === "stop" ? null : asking === "pause" ? (
          <Card className="mb-3">
            <Text variant="headline" className="mb-3">Pause for how long?</Text>
            <ListGroup>{[1, 2, 4].map((w) => <ListRow key={w} title={w === 1 ? "One week" : `${w === 2 ? "Two" : "Four"} weeks`} onPress={() => void act("pause", () => pausePlan(w))} testID={`autopilot-pause-${w}`} />)}</ListGroup>
            <Button title="Don't pause" variant="ghost" className="mt-2" onPress={() => setAsking(null)} />
          </Card>
        ) : <Button title="Pause" variant="ghost" onPress={() => setAsking("pause")} testID="autopilot-pause" />}
        {asking === "stop" ? (
          <Card>
            <Text variant="headline">Stop weekly pickups?</Text>
            <Text variant="body" className="mt-1">{data.next.some((n) => n.state === "booked") ? "The one that's booked still comes. Skip it first if you don't want it." : "Nothing is booked, and nothing will be."}</Text>
            <Button title="Stop them" className="mt-4" loading={busy === "stop"} onPress={() => void act("stop", stopPlan)} testID="autopilot-stop-yes" />
            <Button title="Keep them" variant="ghost" className="mt-2" onPress={() => setAsking(null)} />
          </Card>
        ) : <Button title="Stop weekly pickups" variant="ghost" onPress={() => setAsking("stop")} testID="autopilot-stop" />}
      </View>
    </View>
  );
}

function Setup({ was, cards, onSaved }: { was: Plan | null; cards: StripeCard[] | null; onSaved: () => Promise<void> }) {
  const router = useRouter();
  const [addresses, setAddresses] = useState<Address[] | "error" | null>(null);
  const [addressId, setAddressId] = useState<string | null>(was?.addressId ?? null);
  const [slots, setSlots] = useState<PickupSlot[] | "error" | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [bags, setBags] = useState(was?.bags ?? 2);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const loadSlots = useCallback(async (id: string) => { setSlots(null); setSlots((await fetchPickupSlots(id, 14)) ?? "error"); }, []);
  const load = useCallback(async () => {
    const all = (await fetchAddresses())?.filter(canBookAddress);
    setAddresses(all ?? "error");
    const first = all?.find((a) => a.id === was?.addressId) ?? all?.[0];
    if (first) { setAddressId((id) => id ?? first.id); await loadSlots(first.id); }
  }, [loadSlots, was?.addressId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!addresses || addresses === "error" || !cards) return <LoadState status={addresses === "error" ? "error" : "loading"} what="your addresses" testID="autopilot-setup" onRetry={() => { setAddresses(null); void load(); }} />;
  if (addresses.length === 0) return <EmptyState testID="autopilot-no-address" title="Add your address first" body="We'll show you the days we pick up there." action={{ label: "Add an address", onPress: () => router.push("/address/search") }} />;
  if (cards.length === 0) return <EmptyState testID="autopilot-needs-card" title="Save a card first" body="Nothing is charged until we count your bags." action={{ label: "Add a card", onPress: () => router.push("/payment-methods") }} />;

  // Each day and time once, at its next date. A day we added just once, like a holiday week's, isn't weekly.
  const often = (s: PickupSlot) => Array.isArray(slots) && slots.some((x) => x.serviceDate !== s.serviceDate && weekdayLabel(x.serviceDate) === weekdayLabel(s.serviceDate));
  const weekly = Array.isArray(slots) ? slots.filter(often).filter((s, i, all) => all.findIndex((x) => weekdayLabel(x.serviceDate) === weekdayLabel(s.serviceDate) && x.windowLabel === s.windowLabel) === i) : [];
  const same = was ? weekly.find((s) => weekdayLabel(s.serviceDate) === weekdayName(was.weekday) && s.windowLabel === was.time) : undefined;
  const slot = weekly.find((s) => s.startsAt === picked) ?? same;
  const card = cards.find((c) => c.id === was?.card) ?? cards.find((c) => c.isDefault) ?? cards[0]!;
  const terms = slot ? `We pick up ${bagWord(bags)} every ${weekdayLabel(slot.serviceDate)}, ${slot.windowLabel}, until you stop. After we count your bags, we charge ${cardName(card)}. At today's price, ${bagWord(bags)} ${bags === 1 ? "is" : "are"} ${money(bagSubtotalCents(bags))}. We tell you two days before and the day before. Skip, pause, or stop here any time before your driver comes.` : null;
  const save = async () => {
    if (!slot || !terms || !addressId || busy) return;
    setBusy(true);
    const no = outcome(await savePlan({ addressId, startsAt: slot.startsAt, bags, card: card.id, agreedTo: terms }));
    setProblem(no);
    if (!no) await onSaved();
    setBusy(false);
  };
  return (
    <View testID="autopilot-setup">
      {was ? null : <Text variant="body" className="mb-4">Same day, same time, every week. We book it, and we remind you.</Text>}
      {addresses.length > 1 ? (
        <>
          <Text variant="title2" accessibilityRole="header">Where</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Where" className="mb-4">{addresses.map((a) => <Choice key={a.id} on={a.id === addressId} title={a.label} detail={a.line1} onPress={() => { setAddressId(a.id); setPicked(null); void loadSlots(a.id); }} testID={`autopilot-at-${a.id}`} />)}</View>
        </>
      ) : null}
      <Text variant="title2" accessibilityRole="header">When</Text>
      {slots === null || slots === "error" ? <LoadState status={slots === "error" ? "error" : "loading"} what="pickup days" testID="autopilot-days" rows={2} onRetry={() => { if (addressId) void loadSlots(addressId); }} />
        : weekly.length === 0 ? <Text variant="body" className="my-3" testID="autopilot-no-days">No pickup days are open here right now.</Text>
          : <View accessibilityRole="radiogroup" accessibilityLabel="When">{weekly.map((s, i) => <Choice key={s.startsAt} on={s.startsAt === slot?.startsAt} title={`${weekdayLabel(s.serviceDate)}s, ${s.windowLabel}`} detail={`Starting ${dayLabel(s.serviceDate)}`} onPress={() => setPicked(s.startsAt)} testID={`autopilot-when-${i}`} />)}</View>}
      <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">How many bags</Text>
      <BagStepper bags={bags} onChange={setBags} min={1} max={10} />
      <Card className="mt-6" testID="autopilot-terms"><Text variant="body">{terms ?? "Pick a day to see what you're agreeing to."}</Text></Card>
      {problem ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="autopilot-problem">{problem}</Text> : null}
      <Button title={was ? "Save the change" : "Agree and start"} className="mt-4" disabled={!slot} loading={busy} onPress={() => void save()} testID="autopilot-start" />
    </View>
  );
}
