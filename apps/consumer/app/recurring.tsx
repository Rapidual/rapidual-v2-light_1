import { useCallback, useEffect } from "react";
import { View, Pressable } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Screen, Text, Card } from "@rapidual/ui";
import { SERVICE_HOURS, SERVICE_WEEKDAYS } from "@rapidual/shared";
import { daysOfWeek } from "@rapidual/utils";
import { useFocusEffect, useRouter } from "expo-router";
import { LoadState } from "@/components/LoadState";
import { AutopilotScreen } from "@/autopilot/Autopilot";
import { fetchAutopilot, useAutopilotOn } from "@/autopilot/data";
import { useColors } from "@/theme/tokens";
import { useRecurring } from "@/store/recurring";
import { useGoBack } from "@/hooks/useGoBack";

/**
 * Saves a preference in standing_pickups. No server job books from it, so this
 * screen never says a driver is coming.
 */
export default function Recurring() {
  const on = useAutopilotOn((s) => s.on);
  // Asked on every visit, so it opens the right screen as soon as weekly pickups are on for them.
  useEffect(() => { void fetchAutopilot(); }, []);
  return on ? <AutopilotScreen /> : <UsualDay />;
}

function UsualDay() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  const router = useRouter();
  const { active, weekday, bags, load, unsaved, change, hydrate } = useRecurring();
  const again = useCallback(() => { void hydrate(); }, [hydrate]);
  useFocusEffect(again);

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Usual pickup day</Text>
      </View>

      {load !== "ready" ? <LoadState status={load} what="your usual day" onRetry={again} testID="recurring" rows={2} /> : (
      <>
      {unsaved ? <Text accessibilityRole="alert" testID="recurring-unsaved" className="mb-3" style={{ color: colors.owed }}>That didn't save. Try again.</Text> : null}
      <Card elevated className="flex-row items-center">
        <View className="flex-1">
          <Text variant="heading" className="text-base">Save my usual day</Text>
          <Text variant="caption" className="mt-0.5">We remember it, so booking is quick. You still book each pickup.</Text>
        </View>
        <Pressable onPress={() => { tick(); change({ active: !active }); }} accessibilityRole="switch" accessibilityLabel="Save my usual day" accessibilityState={{ checked: active }} hitSlop={8}>
          <Ionicons name={active ? "toggle" : "toggle-outline"} size={40} color={active ? colors.orange : colors.inkFaint} />
        </Pressable>
      </Card>

      <View style={{ opacity: active ? 1 : 0.4 }} pointerEvents={active ? "auto" : "none"}>
        <Text variant="heading" className="mt-6 mb-3">Pickup day</Text>
        <View className="flex-row flex-wrap gap-2">
          {SERVICE_WEEKDAYS.map((i) => (
            <Pressable
              key={i}
              accessibilityRole="radio"
              accessibilityState={{ selected: i === weekday }}
              accessibilityLabel={daysOfWeek[i]}
              onPress={() => { tick(); change({ weekday: i }); }}
              style={{ minHeight: 44, justifyContent: "center" }}
              className={`px-4 py-2.5 rounded-xl ${i === weekday ? "bg-primary" : "bg-navy-700 border border-navy-600/60"}`}
            >
              <Text className={i === weekday ? "text-on-primary font-semibold" : "text-ink-muted"}>{daysOfWeek[i]}</Text>
            </Pressable>
          ))}
        </View>

        <Text variant="caption" className="mt-3">Pickups run {SERVICE_HOURS}.</Text>

        <Text variant="heading" className="mt-6 mb-3">Usual bags</Text>
        <Card className="flex-row items-center justify-between">
          <Pressable onPress={() => { tick(); change({ bags: bags - 1 }); }} disabled={bags <= 1} accessibilityRole="button" accessibilityLabel={`One bag fewer, ${bags} now`} accessibilityState={{ disabled: bags <= 1 }} className="w-11 h-11 rounded-full bg-navy-600 border border-navy-500 items-center justify-center"><Ionicons name="remove" size={22} color={colors.ink} /></Pressable>
          <Text variant="display">{bags}</Text>
          <Pressable onPress={() => { tick(); change({ bags: bags + 1 }); }} accessibilityRole="button" accessibilityLabel={`One bag more, ${bags} now`} className="w-11 h-11 rounded-full bg-primary items-center justify-center"><Ionicons name="add" size={22} color={colors.onPrimary} /></Pressable>
        </Card>

      </View>
      </>
      )}

      <Button
        title="Book a pickup"
        className="mt-6"
        testID="recurring-book"
        onPress={() => router.push({ pathname: "/schedule", params: active ? { bags: String(bags) } : {} })}
      />

    </Screen>
  );
}
