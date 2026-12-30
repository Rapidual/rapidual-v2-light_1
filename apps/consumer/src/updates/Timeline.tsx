import type { ReactNode } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { whenLabel } from "@rapidual/shared";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import type { Line, StepKey } from "./data";

/** What each step says once it's done, and while it's happening. */
const WORDS: Record<StepKey, { done: string; now: string; note: string }> = {
  booked: { done: "Booked", now: "Booked", note: "We'll tell you when your driver is on the way." },
  pickup_way: { done: "Driver came", now: "Your driver is on the way", note: "Leave your bags out." },
  picked_up: { done: "Picked up", now: "Picked up", note: "Your bags are on their way to WashHQ." },
  at_washhq: { done: "At WashHQ", now: "At WashHQ", note: "We're counting, washing, and folding." },
  clean: { done: "Clean", now: "Clean and folded", note: "Waiting for a driver to bring it home." },
  return_way: { done: "On the way home", now: "On the way home", note: "Your driver has your bags." },
  delivered: { done: "Delivered", now: "Delivered", note: "" },
  placed: { done: "We have it", now: "We have your order", note: "We'll buy it at the store next." },
  buying: { done: "Shopped", now: "We're buying it", note: "We'll ask you first if something's out." },
  bought: { done: "Bought", now: "It's bought", note: "A driver picks it up next." },
  on_way: { done: "On the way", now: "On the way", note: "Your driver has it." },
};
const NEXT: Record<StepKey, string> = { booked: "Booked", pickup_way: "Driver on the way", picked_up: "Picked up", at_washhq: "At WashHQ", clean: "Clean and folded", return_way: "On the way home", delivered: "Delivered", placed: "We have it", buying: "We buy it", bought: "Bought", on_way: "On the way" };

/** Where an order is, from start to door. Each time is when it really happened, and a step nobody recorded has none. `under` goes beneath its step. */
export function Timeline({ line, under = {} }: { line: Line; under?: Partial<Record<StepKey, ReactNode>> }) {
  const { colors } = useTheme();
  const large = useLargeText();
  if (line.ended || line.steps.length === 0) return null;
  return (
    <View testID="timeline" accessibilityLiveRegion="polite">
      {line.steps.map((s, i) => {
        const done = s.state === "done", now = s.state === "now", last = i === line.steps.length - 1;
        const title = done ? WORDS[s.key].done : now ? WORDS[s.key].now : NEXT[s.key];
        const note = now ? (line.problem ? "There's a problem with the delivery. We're on it, and we'll call you." : line.asking && s.key === "buying" ? "Something's out. We need your answer." : WORDS[s.key].note) : null;
        return (
          <View key={s.key} className="flex-row" testID={`step-${s.key}`}>
            <View className="items-center mr-4" style={{ width: 24 }}>
              <View className="items-center justify-center rounded-full" style={{ width: 24, height: 24, backgroundColor: done || now ? colors.primary : "transparent", borderWidth: done || now ? 0 : 2, borderColor: colors.line }}>
                {done ? <Ionicons name="checkmark" size={15} color={colors.onPrimary} /> : now ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.onPrimary }} /> : null}
              </View>
              {last ? null : <View style={{ width: 2, flex: 1, minHeight: 18, marginVertical: 3, backgroundColor: done ? colors.primary : colors.line }} />}
            </View>
            <View className="flex-1 pb-5">
              <View className={large ? "" : "flex-row items-baseline justify-between"} style={{ columnGap: 8 }} accessible accessibilityLabel={[title, s.at ? whenLabel(s.at) : null, now ? "now" : done ? "done" : "not yet", note].filter(Boolean).join(", ")}>
                <Text variant={now ? "title2" : "headline"} style={{ flexShrink: 1, color: s.state === "next" ? colors.ink2 : colors.ink }}>{title}</Text>
                {s.at ? <Text variant="footnote">{whenLabel(s.at)}</Text> : null}
              </View>
              {note ? <Text variant="body" className="mt-0.5" testID="timeline-note">{note}</Text> : null}
              {under[s.key] ?? null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
