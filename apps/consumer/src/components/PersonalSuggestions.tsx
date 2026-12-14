import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Text, space } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { SectionHeader } from "@/components/home/SectionHeader";
import type { Suggestion, SuggestionAction, SuggestionStats } from "@/lib/suggestions";

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="flex-1 items-center">
      <Text variant="headline">{value}</Text>
      <Text variant="caption">{label}</Text>
    </View>
  );
}

/** The original web app's "Personalized for You" block. */
export function PersonalSuggestions({
  suggestions,
  stats,
  onAction,
  showStats = true,
}: {
  suggestions: Suggestion[];
  stats: SuggestionStats;
  onAction: (a: SuggestionAction) => void;
  /** False while the figures still come from the mock activity seed. */
  showStats?: boolean;
}) {
  if (suggestions.length === 0 && (!showStats || stats.orders === 0)) return null;
  return (
    <View>
      <SectionHeader title="Personalized for You" icon="sparkles" />
      {suggestions.map((s) => (
        <Card key={s.id} style={{ marginBottom: space[2] }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
            <View className="rounded-xl bg-orange-500/15 items-center justify-center" style={{ width: space[10], height: space[10] }}>
              <Ionicons name={s.icon} size={18} color={colors.orange} />
            </View>
            <View style={{ flex: 1, marginLeft: space[3] }}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text variant="headline" style={{ flex: 1 }}>{s.title}</Text>
                {typeof s.match === "number" ? (
                  <Text variant="caption" style={{ color: colors.success }}>{s.match}% match</Text>
                ) : null}
              </View>
              <Text variant="caption" style={{ marginTop: space[1] }}>{s.reason}</Text>
              {s.detail ? <Text variant="caption" style={{ color: colors.success, marginTop: space[1] }}>{s.detail}</Text> : null}
              <Pressable
                onPress={() => onAction(s.action)}
                accessibilityRole="button"
                accessibilityLabel={s.cta}
                className="self-start rounded-full bg-navy-600 border border-navy-500 active:opacity-80"
                style={{ marginTop: space[2], paddingHorizontal: space[3], paddingVertical: space[2] }}
              >
                <Text variant="caption" style={{ color: colors.primary }}>{s.cta}</Text>
              </Pressable>
            </View>
          </View>
        </Card>
      ))}
      {showStats ? (
        <Card className="flex-row" style={{ paddingVertical: space[3] }}>
          <Stat value={String(stats.orders)} label="Orders" />
          <Stat value={stats.avgBags == null ? "–" : String(stats.avgBags)} label="Avg Bags" />
          <Stat value={String(stats.retailers)} label="Retailers" />
        </Card>
      ) : null}
    </View>
  );
}
