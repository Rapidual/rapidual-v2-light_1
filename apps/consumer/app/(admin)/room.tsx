import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { clockLabel, momentLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { refundOrder } from "@/admin/data";
import { MoneyBack } from "@/admin/MoneyBack";
import { MoneyTab } from "@/admin/MoneyTab";
import { fetchMoney, type MoneyWatch } from "@/admin/moneyWatch";
import { REASONS, REFUND_STATUS, money, most, reasonOf } from "@/admin/orderWords";
import { Call, Figure, Figures, Segments } from "@/admin/parts";
import { answerHelp, fetchContext, type Context } from "@/admin/roomContext";
import { byRisk, clockOf, fetchRoom, refundStore, type Report, type Risk, type Room, type RoomStop, type ToBuy } from "@/admin/room";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";
import { StaffPhoto } from "@/staff/components/StaffPhoto";
import { setReportResolved } from "@/staff/data/reports";
import { ocToday } from "@/staff/lib/ocDate";
import { colors as staff } from "@/staff/theme/tokens";
import { KINDS, kindOf } from "@/staff/route/kinds";
import { useOps } from "@/staff/store/manifest";
import { useOnReconnect } from "@/store/online";

export const ROOM_MS = 20_000;
type Tab = "orders" | "reports" | "money";

/** Ops on a live day: what's due and when, who has it, and what someone told us. */
export default function OpsRoom() {
  const goBack = useGoBack("/(admin)/admin-account");
  const [room, setRoom] = useState<Room | "old" | null | undefined>(undefined);
  const [stale, setStale] = useState(false), [tab, setTab] = useState<Tab>("orders"), [now, setNow] = useState(() => Date.now());
  // Null when it didn't load, and the tab says so. Money nobody can see is worse than an error.
  const [watch, setWatch] = useState<MoneyWatch | "old" | null | undefined>(undefined);
  const [about, setAbout] = useState<ReadonlyMap<string, Context>>(new Map());
  const load = useCallback(async () => {
    const [found, cash, more] = await Promise.all([fetchRoom(), fetchMoney(), fetchContext()]);
    if (more && more !== "old") setAbout(more);
    setWatch((was) => cash ?? (was && was !== "old" ? was : null));
    setStale(found === null);
    setRoom((was) => found ?? (was && was !== "old" ? was : null));
    setNow(Date.now());
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    if (!useOps.getState().ready) void useOps.getState().hydrate();
    const again = setInterval(() => { if (AppState.currentState === "active") void load(); }, ROOM_MS);
    return () => clearInterval(again);
  }, [load]));
  useOnReconnect(() => void load());
  // The countdowns move between answers.
  useEffect(() => { const tick = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(tick); }, []);

  if (!room || room === "old" || !room.on) {
    return (
      <Screen>
        <Header title="War room" onBack={goBack} />
        {room === "old" || room?.on === false ? <EmptyState testID="room-off" title={room === "old" ? "The server doesn't have this yet" : "This isn't open yet"} body={room === "old" ? "Apply migration 0127 first." : "Turn it on in Admin, Account, Switches."} action={{ label: "Done", onPress: goBack }} />
          : <LoadState status={room === null ? "error" : "loading"} what="the war room" testID="room" onRetry={() => { setRoom(undefined); void load(); }} />}
      </Screen>
    );
  }
  const at = now + room.skew, list = byRisk<RoomStop | ToBuy>([...room.stops, ...room.toBuy], at, room.amberMinutes);
  const all = list.map((x) => clockOf(x, at, room.amberMinutes).risk), many = (r: Risk) => all.filter((x) => x === r).length;
  const cash = watch === undefined || watch === "old" || watch?.on === false ? undefined : watch;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="War room" onBack={goBack} />
      <View testID="room-screen">
        <Card elevated className="mb-4">
          <Figures>
            <Figure label="Late" value={String(many("late"))} testID="room-late" />
            <Figure label="Due soon" value={String(many("soon"))} testID="room-soon" />
            <Figure label="Reports" value={String(room.reports.length)} testID="room-reports" />
          </Figures>
          <Text variant="footnote" className="mt-3" testID="room-updated">{`Updated ${clockLabel(new Date(now))}${stale ? ". Couldn't refresh." : ""}`}</Text>
        </Card>
        <Segments label="What to see" options={[{ id: "orders", label: `Orders, ${all.length}` }, { id: "reports", label: `Reports, ${room.reports.length}` }, ...(cash === undefined ? [] : [{ id: "money" as const, label: cash ? `Money, ${cash.problems.length}` : "Money" }])]} value={tab} onChange={setTab} />
        {tab === "money" && cash !== undefined ? (cash ? <MoneyTab watch={cash} onChange={load} /> : <LoadState status="error" what="the money checks" testID="money" onRetry={() => void load()} />) : tab === "orders" ? (
          all.length === 0 ? <EmptyState testID="room-clear" title="Nothing is open right now" action={{ label: "Check again", onPress: () => void load() }} /> : (
            list.map((x) => ("stores" in x ? <Buy key={x.id} o={x} at={at} amber={room.amberMinutes} /> : <Stop key={x.id} s={x} at={at} amber={room.amberMinutes} onChange={load} />))
          )
        ) : room.reports.length === 0 ? <EmptyState testID="room-no-reports" title="No open reports" action={{ label: "Check again", onPress: () => void load() }} />
          : room.reports.map((r) => <ReportCard key={r.id} r={r} about={about.get(r.id) ?? null} onChange={load} />)}
      </View>
    </Screen>
  );
}

/** The time left, in a color and in words. The words say it alone. */
function Clock({ due, eta, at, amber }: { due: number | null; eta?: number | null; at: number; amber: number }) {
  const { colors } = useTheme();
  const { risk, says } = clockOf({ due, eta }, at, amber), color = risk === "late" ? colors.danger : risk === "soon" ? staff.warning : colors.ink3;
  return (
    <View className="flex-row items-center" testID={`clock-${risk}`} accessible accessibilityLabel={`${risk === "late" ? "Late. " : risk === "soon" ? "Due soon. " : ""}${says}`}>
      <Ionicons name={risk === "fine" ? "time-outline" : "alert-circle"} size={18} color={color} />
      <Text variant="headline" className="ml-1.5" style={{ color: risk === "fine" ? colors.ink : color, fontVariant: ["tabular-nums"], flexShrink: 1 }}>{says}</Text>
    </View>
  );
}

function Buy({ o, at, amber }: { o: ToBuy; at: number; amber: number }) {
  const router = useRouter();
  return (
    <Card className="mb-3" testID={`room-buy-${o.id}`}>
      <Clock due={o.due} at={at} amber={amber} />
      <Text variant="headline" className="mt-2">{`Buy at ${o.stores}`}</Text>
      <Text variant="body">{`For ${o.name}. ${o.started ? "Someone has started." : "Nobody has started."}`}</Text>
      <Button title="Open it" size="md" className="mt-3" onPress={() => router.push("/same-day")} testID={`room-open-${o.id}`} />
    </Card>
  );
}

function Stop({ s, at, amber, onChange }: { s: RoomStop; at: number; amber: number; onChange: () => Promise<void> }) {
  const { colors } = useTheme();
  const drivers = useOps((x) => x.drivers), assignStop = useOps((x) => x.assignStop), canAssign = useOps((x) => x.roles.admin);
  const [choosing, setChoosing] = useState(false), [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const others = drivers.filter((d) => d.id !== s.driverId).sort((a, b) => Number(b.online) - Number(a.online));
  const give = async (driverId: string) => {
    if (busy) return;
    setBusy(driverId);
    // One left over from another day comes to today with its new driver.
    const today = ocToday(), no = outcome(await assignStop(s.id, driverId, s.date < today ? today : s.date));
    setBusy(null);
    setProblem(no);
    if (!no) { setChoosing(false); await onChange(); }
  };
  const open = choosing || !s.driverId;
  return (
    <Card className="mb-3" testID={`room-stop-${s.id}`}>
      <Clock due={s.due} eta={s.eta} at={at} amber={amber} />
      <Text variant="headline" className="mt-2">{s.name}</Text>
      <Text variant="body">{`${s.onDemand ? "Pick up now" : KINDS[kindOf(s.kind)].name}, ${s.address}`}</Text>
      <Text variant="body" className="mt-1">{[s.driver ? `${s.driver}, ${s.here ? `there since ${clockLabel(new Date(s.here))}` : s.onWay ? "on the way" : "not started"}` : "No driver yet", s.eta ? `about ${clockLabel(new Date(s.eta))}` : null].filter(Boolean).join(", ")}</Text>
      {s.ready === false ? <Text variant="body" className="mt-1" testID={`room-not-ready-${s.id}`}>The bags aren't clean yet.</Text> : null}
      <Call who={s.name} phone={s.phone} />
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert">{problem}</Text> : null}
      {!canAssign ? null : open ? (
        <View className="mt-3">
          <Text variant="footnote" className="mb-2">{others.length === 0 ? "No other approved drivers." : s.shopOrderId ? "The whole store order goes with the driver you pick." : "Give it to"}</Text>
          <View className="flex-row flex-wrap" style={{ gap: 8 }}>
            {others.map((d) => (
              <Pressable key={d.id} onPress={() => void give(d.id)} disabled={busy !== null} accessibilityRole="button" accessibilityLabel={`Give ${s.name} to ${d.name}, ${d.online ? "online" : "offline"}`} testID={`room-give-${s.id}-${d.id}`} style={{ minHeight: 44, maxWidth: "100%", opacity: busy && busy !== d.id ? 0.5 : 1 }} className="flex-row items-center rounded-3xl bg-primary px-4 py-2 active:opacity-80">
                <Text variant="subhead" style={{ color: colors.onPrimary, flexShrink: 1, fontWeight: "600" }}>{`${d.name}${d.online ? ", online" : ""}`}</Text>
              </Pressable>
            ))}
          </View>
          {s.driverId ? <Button title="Keep this driver" variant="ghost" size="md" className="mt-2" onPress={() => setChoosing(false)} /> : null}
        </View>
      ) : <Button title="Change driver" variant="secondary" size="md" className="mt-2" onPress={() => setChoosing(true)} testID={`room-change-${s.id}`} />}
    </Card>
  );
}

const STORE_REASONS = [{ id: "missing", title: "Something was missing" }, { id: "quality", title: "It wasn't right" }, { id: "damage", title: "Something was damaged" }, { id: "late", title: "It came late" }, { id: "other", title: "Something else" }] as const;
const why = (reason: string) => (reason === "item" ? "An item went back" : STORE_REASONS.find((r) => r.id === reason)?.title ?? reasonOf(reason));

function ReportCard({ r, about, onChange }: { r: Report; about: Context | null; onChange: () => Promise<void> }) {
  const router = useRouter();
  const large = useLargeText();
  const [paying, setPaying] = useState(false), [busy, setBusy] = useState(false), [sent, setSent] = useState<number | null>(null), [problem, setProblem] = useState<string | null>(null);
  const resolve = async () => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await setReportResolved(r.id, true));
    setBusy(false);
    setProblem(no);
    if (!no) await onChange();
  };
  const [writing, setWriting] = useState(false), [words, setWords] = useState("");
  const reply = async () => {
    if (busy) return;
    setBusy(true);
    const no = outcome(await answerHelp(r.id, words));
    setBusy(false);
    setProblem(no);
    if (!no) { setWriting(false); await onChange(); }
  };
  const store = r.shopOrderId, used = r.refunds.map((f) => ({ ...f, requestId: null, note: null, failure: null, at: "", status: f.status as "new" | "pending" | "succeeded" | "failed" }));
  return (
    <Card className="mb-3" testID={`room-report-${r.id}`}>
      <Text variant="headline">{about?.topic ? (about.topic === "laundry" ? "A question about laundry" : "A message for the concierge") : r.title}</Text>
      <Text variant="footnote" className="mt-0.5">{`${r.name}, ${momentLabel(r.at)}`}</Text>
      {r.details ? <Text variant="body" className="mt-2">{r.details}</Text> : null}
      {about ? (
        <View className="mt-3 rounded-2xl bg-surface-2 px-3 py-2.5" testID={`room-about-${r.id}`}>
          <Text variant="footnote">{[`${about.store ? "Store" : "Laundry"} ${about.code}`, about.where].filter(Boolean).join(", ")}</Text>
          {about.about.map((line) => <Text key={line} variant="footnote" className="mt-0.5">{line}</Text>)}
        </View>
      ) : null}
      {r.photo ? <StaffPhoto path={r.photo} alt={r.photo.split("/")[1] === "plant" ? "Photo WashHQ took" : undefined} /> : null}
      <Call who={r.name} phone={r.phone} />
      {r.refunds.map((f, i) => <Text key={i} variant="footnote" className={`mt-1 ${f.status === "failed" ? "text-danger" : ""}`}>{[`${money(f.cents)} back`, why(f.reason), REFUND_STATUS[f.status as keyof typeof REFUND_STATUS], f.by].filter(Boolean).join(", ")}</Text>)}
      {sent !== null ? <Text variant="body" className="mt-3" accessibilityRole="alert" testID="refund-done">{`${money(sent)} is going back to their card. We told them.`}</Text> : null}
      {problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="room-problem">{problem}</Text> : null}
      {paying ? (
        <MoneyBack who={r.name} onCancel={() => setPaying(false)} onDone={async (c) => { setSent(c); setPaying(false); await onChange(); }}
          {...(store ? { reasons: STORE_REASONS, max: () => r.refundableCents, foot: "Only the team sees this note.", send: (x) => refundStore({ orderId: store, ...x }) }
            : { reasons: REASONS, max: (reason: string | null) => most({ refundableCents: r.refundableCents, refunds: used }, reason), foot: "Only the team sees this note. The driver keeps the tip.", send: (x) => refundOrder({ orderId: r.orderId!, ...x }) })} />
      ) : writing ? (
        <View className="mt-3">
          <Input label="Your answer" value={words} onChangeText={setWords} maxLength={300} multiline testID={`room-words-${r.id}`} />
          <Text variant="footnote" className="-mt-2 mb-3">It goes to their phone, and closes this.</Text>
          <Button title="Send the answer" size="md" loading={busy} disabled={words.trim().length < 2} onPress={() => void reply()} testID={`room-send-${r.id}`} />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setWriting(false)} />
        </View>
      ) : about?.topic ? <Button title="Answer" size="md" className="mt-3" onPress={() => setWriting(true)} testID={`room-reply-${r.id}`} /> : r.ownForm ? <Button title="Answer it in Reports" size="md" className="mt-3" onPress={() => router.navigate("/reports")} testID={`room-answer-${r.id}`} /> : (
        <View className={large ? "mt-3" : "mt-3 flex-row"} style={{ gap: 8 }}>
          <Button title="Resolved" size="md" className={large ? "" : "flex-1"} loading={busy} onPress={() => void resolve()} testID={`room-resolve-${r.id}`} />
          {r.refundableCents > 0 ? <Button title="Send money back" variant="secondary" size="md" className={large ? "" : "flex-1"} onPress={() => { setSent(null); setPaying(true); }} testID={`room-refund-${r.id}`} /> : null}
        </View>
      )}
    </Card>
  );
}
