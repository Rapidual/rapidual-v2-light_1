import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import type { Suggestion, SuggestionAction, SuggestionStats } from "@/lib/suggestions";

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="flex-1 items-center">
      <Text className="text-ink font-extrabold text-lg">{value}</Text>
      <Text variant="caption">{label}</Text>
    </View>
  );
}

/** The original web app's "Personalized for You" block. */
export function PersonalSuggestions({
  suggestions,
  stats,
  onAction,
}: {
  suggestions: Suggestion[];
  stats: SuggestionStats;
  onAction: (a: SuggestionAction) => void;
}) {
  if (suggestions.length === 0 && stats.orders === 0) return null;
  return (
    <View>
      <View className="flex-row items-center mb-3">
        <Ionicons name="sparkles" size={18} color={colors.orange} />
        <Text variant="heading" className="text-base ml-2">Personalized for You</Text>
      </View>
      {suggestions.map((s) => (
        <Card key={s.id} className="mb-2.5">
          <View className="flex-row items-start">
            <View className="w-10 h-10 rounded-xl bg-orange-500/15 items-center justify-center">
              <Ionicons name={s.icon} size={18} color={colors.orange} />
            </View>
            <View className="flex-1 ml-3">
              <View className="flex-row items-center">
                <Text variant="heading" className="text-sm flex-1">{s.title}</Text>
                {typeof s.match === "number" ? (
                  <Text className="text-success text-xs font-bold">{s.match}% match</Text>
                ) : null}
              </View>
              <Text variant="caption" className="mt-0.5">{s.reason}</Text>
              {s.detail ? <Text className="text-success text-xs font-semibold mt-0.5">{s.detail}</Text> : null}
              <Pressable onPress={() => onAction(s.action)} accessibilityRole="button" className="self-start mt-2 rounded-full bg-navy-600 border border-navy-500 px-3 py-1.5 active:opacity-80">
                <Text className="text-orange-400 text-xs font-bold">{s.cta}</Text>
              </Pressable>
            </View>
          </View>
        </Card>
      ))}
      <Card className="flex-row py-3">
        <Stat value={String(stats.orders)} label="Orders" />
        <Stat value={stats.avgBags == null ? "–" : String(stats.avgBags)} label="Avg Bags" />
        <Stat value={String(stats.retailers)} label="Retailers" />
      </Card>
    </View>
  );
}
