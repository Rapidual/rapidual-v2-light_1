import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { addDays, dayLabel, pacificDate } from "@rapidual/shared";
import { Card, EmptyState, Screen, Text, useTheme, Skeleton } from "@rapidual/ui";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchReplay, type Replay, type ReplayAnswer, type Report } from "@/admin/data";
import { colors as staffColors } from "@/staff/theme/tokens";
import { BackTitle, DASH } from "@/admin/parts";

const one = (n: number) => n.toFixed(1);

/** Admin: a day that happened, as dispatch sent it and as the engine would have. */
export default function ReplayScreen() {
  const goBack = useGoBack("/(admin)/admin-account");
  const { colors } = useTheme();
  const today = pacificDate();
  const [day, setDay] = useState(() => addDays(today, -1));
  const [answer, setAnswer] = useState<ReplayAnswer | null>(null);
  const request = useRef(0);
  const load = useCallback(async (of: string) => {
    const mine = ++request.current;
    setAnswer(null);
    const next = await fetchReplay(of);
    if (mine === request.current) setAnswer(next);
  }, []);
  useEffect(() => { void load(day); return () => { request.current += 1; }; }, [day, load]);
  const step = (label: string, by: number, icon: "chevron-back" | "chevron-forward", off: boolean) => (
    <Pressable testID={by < 0 ? "replay-earlier" : "replay-later"} onPress={() => setDay(addDays(day, by))} disabled={off} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} className="rounded-full bg-surface-2 items-center justify-center" style={{ width: 48, height: 48, opacity: off ? 0.4 : 1 }}>
      <Ionicons name={icon} size={22} color={colors.ink} />
    </Pressable>
  );
  return (
    <Screen scroll>
      <BackTitle title="Replay a day" onBack={goBack} />
      <View className="flex-row items-center justify-between mb-5" style={{ gap: 12 }}>
        {step("The day before", -1, "chevron-back", false)}
        <Text variant="title2" className="flex-1 text-center" testID="replay-day" accessibilityLiveRegion="polite">{dayLabel(day)}</Text>
        {step("The day after", 1, "chevron-forward", day >= today)}
      </View>
      {answer === null ? <Skeleton label="Replaying the day" testID="replay-loading" />
        : answer.status === "ready" ? <Result replay={answer.replay} />
          : answer.status === "empty" ? <EmptyState testID="replay-empty" icon={<Ionicons name="calendar-outline" size={32} color={colors.ink3} />} title="No stops that day" body="Pick a day that had pickups or deliveries." action={{ label: "Go a day earlier", onPress: () => setDay(addDays(day, -1)) }} />
            : answer.status === "missing" ? <EmptyState testID="replay-missing" title="The routing engine isn't on yet" body="Replay starts working once it's deployed." action={{ label: "Check again", onPress: () => void load(day) }} />
              : <EmptyState testID="replay-error" tone="problem" title="That day didn't replay" body="Check your connection and try again." action={{ label: "Try again", onPress: () => void load(day), testID: "replay-retry" }} />}
    </Screen>
  );
}

const LINES: { label: string; better: "less" | "more"; read: (r: Report) => number | null; show: (n: number) => string }[] = [
  { label: "Miles", better: "less", read: (r) => r.miles, show: one },
  { label: "Hours", better: "less", read: (r) => r.hours, show: one },
  { label: "Stops an hour", better: "more", read: (r) => r.stopsPerHour, show: one },
  { label: "On time", better: "more", read: (r) => r.onTimePct, show: (n) => `${Math.round(n)}%` },
];

function Result({ replay: r }: { replay: Replay }) {
  const { colors } = useTheme();
  const saved = r.milesSaved;
  const cell = (n: number | null, show: (n: number) => string) => (n === null ? DASH : show(n));
  return (
    <View testID="replay-ready">
      <Card className="mb-4">
        <Text variant="display" testID="replay-saved">{saved >= 0.05 ? `${one(saved)} fewer miles` : saved <= -0.05 ? `${one(-saved)} more miles` : "The same miles"}</Text>
        <Text variant="body" className="mt-1">{r.stops} {r.stops === 1 ? "stop" : "stops"}, if the engine had set the order.</Text>
      </Card>
      <Card>
        <View className="flex-row pb-2" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text variant="footnote" style={{ flex: 1.2 }}> </Text>
          <Text variant="footnote" className="flex-1 text-right">Dispatched</Text>
          <Text variant="footnote" className="flex-1 text-right">Optimized</Text>
        </View>
        {LINES.map(({ label, better, read, show }) => {
          const was = read(r.dispatched), now = read(r.optimized);
          const won = was !== null && now !== null && show(was) !== show(now) && (better === "less" ? now < was : now > was);
          return (
            <View key={label} className="flex-row flex-wrap items-center py-3 border-t border-line" accessible accessibilityLabel={`${label}. Dispatched ${was === null ? "not measured" : show(was)}. Optimized ${now === null ? "not measured" : show(now)}.`} testID={`replay-${label}`}>
              <Text variant="body" style={{ flex: 1.2 }}>{label}</Text>
              <Text variant="headline" className="flex-1 text-right" style={{ fontVariant: ["tabular-nums"] }}>{cell(was, show)}</Text>
              <Text variant="headline" className="flex-1 text-right" style={{ fontVariant: ["tabular-nums"], color: won ? staffColors.success : colors.ink }}>{cell(now, show)}</Text>
            </View>
          );
        })}
      </Card>
      <Text variant="footnote" className="mt-3">{r.optimized.untimed > 0 ? `${r.optimized.untimed} ${r.optimized.untimed === 1 ? "stop" : "stops"} had no promised time, so on time leaves ${r.optimized.untimed === 1 ? "it" : "them"} out. ` : ""}Worked out from the real stops. Nothing about the day changes.</Text>
    </View>
  );
}
