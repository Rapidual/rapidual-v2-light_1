import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { SERVICE_WEEKDAYS, weekdayName } from "@rapidual/shared";
import { Button, Card, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchRouteDays, saveRouteDays, type RouteDays } from "@/lib/routeDays";

/** Admin: which weekdays each route picks up on. Customers see a change right away. */
export default function PickupDays() {
  const goBack = useGoBack("/(admin)/admin-account");
  const { colors } = useTheme();
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; routes: RouteDays[] }>({ status: "loading", routes: [] });
  const load = useCallback(async () => {
    const routes = await fetchRouteDays();
    setState(routes ? { status: "ready", routes } : { status: "error", routes: [] });
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-2">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>Pickup days</Text>
      </View>
      <Text variant="subhead" className="mb-5">Every ZIP on a route gets its days. Changes show in booking right away.</Text>
      {state.status === "ready" ? state.routes.map((r) => <Route key={r.routeId} route={r} onSaved={load} />)
        : <LoadState status={state.status} what="pickup days" testID="pickup-days" onRetry={() => { setState({ status: "loading", routes: [] }); void load(); }} />}
    </Screen>
  );
}

const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((d) => b.includes(d));
const pickups = (n: number) => `${n} ${n === 1 ? "pickup" : "pickups"}`;

function Route({ route, onSaved }: { route: RouteDays; onSaved: () => Promise<void> }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const [days, setDays] = useState(route.weekdays);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const dropped = route.weekdays.filter((d) => !days.includes(d) && (route.booked[d] ?? 0) > 0);

  const save = async () => {
    setBusy(true);
    setError(null);
    const answer = await saveRouteDays(route.routeId, days);
    if ("problem" in answer) setError(answer.problem);
    else {
      setLeft(answer.left);
      await onSaved();
    }
    setBusy(false);
  };
  return (
    <Card className="mb-4" testID={`route-${route.routeId}`}>
      <Text variant="title2">{route.name}</Text>
      <Text variant="footnote" className="mt-0.5">{route.zips.join(", ")}</Text>
      <View className="flex-row flex-wrap mt-4" style={{ gap: 6 }}>
        {SERVICE_WEEKDAYS.map((d) => {
          const on = days.includes(d);
          const name = weekdayName(d);
          return (
            <Pressable key={d} onPress={() => { setLeft(0); setDays(on ? days.filter((x) => x !== d) : [...days, d].sort()); }} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={name} testID={`day-${route.routeId}-${d}`} style={{ minHeight: 48, flexGrow: large ? 0 : 1 }} className={`rounded-2xl ${large ? "px-4" : "px-2"} items-center justify-center border ${on ? "bg-primary border-primary" : "bg-surface-2 border-line"}`}>
              <Text variant="headline" style={{ color: on ? colors.onPrimary : colors.ink2 }}>{name.slice(0, 3)}</Text>
            </Pressable>
          );
        })}
      </View>
      {dropped.map((d) => <Text key={d} variant="footnote" className="mt-3 text-danger">{`${pickups(route.booked[d] ?? 0)} already booked on ${weekdayName(d)}. They stay booked.`}</Text>)}
      {left > 0 ? <Text variant="footnote" className="mt-3" accessibilityLiveRegion="polite" testID="days-left">{`Saved. ${pickups(left)} still booked on a day you removed. Drive them or call those customers.`}</Text> : null}
      {error ? <Text variant="body" className="mt-3 text-danger" accessibilityRole="alert">{error}</Text> : null}
      {same(days, route.weekdays) ? null : <Button title={days.length === 0 ? "Pick at least one day" : "Save"} disabled={days.length === 0} loading={busy} className="mt-4" onPress={() => void save()} testID={`save-${route.routeId}`} />}
    </Card>
  );
}
