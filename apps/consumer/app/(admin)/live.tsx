import { useCallback, useMemo, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { clockLabel, dayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { share } from "@/lib/adminNumbers";
import { useOnReconnect } from "@/store/online";
import { BoardMap, tracksOf, TRACK_COLORS, initials } from "@/admin/BoardMap";
import { fetchBoard, stopsPerHour, type Board, type BoardDriver } from "@/admin/data";
import { BackTitle, Call, DASH, Figure, Figures } from "@/admin/parts";
import { KINDS, kindOf } from "@/staff/route/kinds";
import { etaLabel } from "@/staff/route/plan";

export const REFRESH_MS = 20_000;
const perHour = (d: { done: number; minutes: number }) => stopsPerHour(d)?.toFixed(1) ?? DASH;

/** Admin: every route today, on one map. */
export default function Live() {
  const goBack = useGoBack("/(admin)/admin-account");
  const router = useRouter();
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; board: Board; at: Date }>({ status: "loading" });
  const [stale, setStale] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const request = useRef(0);
  const load = useCallback(async () => {
    const mine = ++request.current;
    const board = await fetchBoard();
    if (mine !== request.current) return;
    setStale(board === null);
    // What's on screen stays when a refresh doesn't come back, and says how old it is.
    setState((was) => (board ? { status: "ready", board, at: new Date() } : was.status === "ready" ? was : { status: "error" }));
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, REFRESH_MS);
    return () => { clearInterval(timer); request.current += 1; };
  }, [load]));
  useOnReconnect(() => void load());

  const drivers = state.status === "ready" ? state.board.drivers : null;
  const tracks = useMemo(() => tracksOf(drivers ?? [], picked), [drivers, picked]);

  if (state.status !== "ready") {
    return <Screen scroll><BackTitle title="Today" onBack={goBack} /><LoadState status={state.status} what="today's routes" testID="live" onRetry={() => { setState({ status: "loading" }); void load(); }} /></Screen>;
  }
  const { board, at } = state;
  const sum = (pick: (d: BoardDriver) => number) => board.drivers.reduce((n, d) => n + pick(d), 0);
  const total = sum((d) => d.stops.length), done = sum((d) => d.done);
  return (
    <Screen scroll>
      <BackTitle title="Today" onBack={goBack} />
      <Text variant="footnote" className="mb-3" testID="live-updated">{dayLabel(board.date)} · Updated {clockLabel(at)}{stale ? ". Couldn't refresh." : ""}</Text>
      {board.unassigned > 0 ? (
        <Card className="mb-4" testID="live-unassigned">
          <Text variant="headline">{board.unassigned} {board.unassigned === 1 ? "stop needs" : "stops need"} a driver</Text>
          <Button title="Assign them" size="md" className="mt-3" onPress={() => router.navigate("/dispatch")} testID="live-assign" />
        </Card>
      ) : null}
      {board.drivers.length === 0 ? (
        <EmptyState testID="live-empty" title="Nobody is out today" body="Drivers show here once they go online or have stops." action={{ label: "Assign stops", onPress: () => router.navigate("/dispatch") }} />
      ) : (
        <>
          <View className="rounded-3xl overflow-hidden border border-line mb-4" style={{ height: 300 }} accessible accessibilityRole="image" accessibilityLabel={`Map of ${board.drivers.length} ${board.drivers.length === 1 ? "route" : "routes"}. Each one is listed below.`}>
            <BoardMap tracks={tracks} />
          </View>
          <Card className="mb-4">
            <Figures>
              <Figure label="Stops done" value={`${done} of ${total}`} testID="live-done" />
              <Figure label="Stops an hour" value={perHour({ done, minutes: sum((d) => d.minutes) })} testID="live-rate" />
              <Figure label="On time" value={share(sum((d) => d.onTime), sum((d) => d.timed))} note={sum((d) => d.timed) > 0 ? `${sum((d) => d.onTime)} of ${sum((d) => d.timed)} promised` : undefined} testID="live-ontime" />
            </Figures>
          </Card>
          {board.drivers.map((d, i) => <DriverCard key={d.id} driver={d} color={TRACK_COLORS[i % TRACK_COLORS.length]!} open={picked === d.id} onToggle={() => setPicked(picked === d.id ? null : d.id)} />)}
          {board.placeholderWashHq && board.drivers.some((d) => d.plannedMiles !== null) ? <Text variant="footnote" className="mt-1" testID="live-placeholder">Planned miles use a stand-in address for WashHQ until the real one is set.</Text> : null}
        </>
      )}
    </Screen>
  );
}

const STATUS: Record<string, string> = { pending: "Not started", enroute: "On the way", completed: "Done", exception: "Problem" };

function DriverCard({ driver: d, color, open, onToggle }: { driver: BoardDriver; color: string; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const state = d.online ? (d.at ? "Online" : "Online, no location") : d.since ? "Off shift" : "Not online yet";
  return (
    <Card className="mb-3" testID={`live-driver-${d.id}`}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${d.name}, ${state}, ${d.done} of ${d.stops.length} stops done`} style={{ minHeight: 48 }} className="flex-row items-center active:opacity-80" testID={`live-open-${d.id}`}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: color, alignItems: "center", justifyContent: "center" }}><Text maxFontSizeMultiplier={1} style={{ fontWeight: "700", color: "#070C18" }}>{initials(d.name)}</Text></View>
        <View className="flex-1 ml-3"><Text variant="headline">{d.name}</Text><Text variant="footnote" className="mt-0.5">{state}{d.since && d.online ? ` since ${clockLabel(d.since)}` : ""}</Text></View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.ink3} />
      </Pressable>
      <View className="h-1.5 rounded-full bg-surface-2 my-3 overflow-hidden" accessibilityElementsHidden><View style={{ height: "100%", borderRadius: 3, backgroundColor: color, width: `${d.stops.length ? (d.done / d.stops.length) * 100 : 0}%` }} /></View>
      <Figures>
        <Figure label="Stops done" value={`${d.done} of ${d.stops.length}`} />
        <Figure label="An hour" value={perHour(d)} />
        <Figure label="On time" value={share(d.onTime, d.timed)} />
        <Figure label="Planned miles" value={d.plannedMiles === null ? DASH : d.plannedMiles.toFixed(1)} />
      </Figures>
      {d.problems > 0 ? <Text variant="footnote" className="mt-3 text-danger">{d.problems} {d.problems === 1 ? "problem" : "problems"} reported</Text> : null}
      {open ? (
        <View className="mt-3 pt-1 border-t border-line" testID={`live-stops-${d.id}`}>
          <Call who={d.name} phone={d.phone} />
          {d.stops.length === 0 ? <Text variant="body" className="py-2">No stops today.</Text> : d.stops.map((s) => {
            const when = s.doneAt ? clockLabel(s.doneAt) : s.etaMin !== null ? `About ${etaLabel(s.etaMin)}` : null;
            const late = s.onTime === false;
            return (
              <View key={s.id} className={`${large ? "" : "flex-row "}py-2.5 border-t border-line`} style={{ gap: 10 }} accessible accessibilityLabel={[KINDS[kindOf(s.kind)].name, s.name, STATUS[s.status], when, late ? "late" : null].filter(Boolean).join(", ")}>
                <View className={large ? "" : "flex-1"}><Text variant="body">{KINDS[kindOf(s.kind)].name}</Text><Text variant="footnote">{s.name} · {s.address}</Text></View>
                <View className={large ? "" : "items-end"}><Text variant="subhead" className={s.status === "exception" || late ? "text-danger" : ""}>{late ? "Done late" : STATUS[s.status]}</Text>{when ? <Text variant="footnote">{when}</Text> : null}</View>
              </View>
            );
          })}
        </View>
      ) : null}
    </Card>
  );
}
