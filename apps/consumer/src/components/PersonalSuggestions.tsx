import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Card, Text, space } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { SectionHeader } from "@/components/home/SectionHeader";
import type { Suggestion, SuggestionAction } from "@/lib/suggestions";

/** Shortcuts built from the customer's own orders. Each says why it is here. Nothing shows without a reason. */
export function PersonalSuggestions({
  suggestions,
  onAction,
}: {
  suggestions: Suggestion[];
  onAction: (a: SuggestionAction) => void;
}) {
  const colors = useColors();
  if (suggestions.length === 0) return null;
  return (
    <View>
      <SectionHeader title="For you" />
      {suggestions.map((s) => (
        <Card key={s.id} style={{ marginBottom: space[2] }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
            <View className="rounded-xl bg-orange-500/15 items-center justify-center" style={{ width: space[10], height: space[10] }}>
              <Ionicons name={s.icon} size={18} color={colors.orange} />
            </View>
            <View style={{ flex: 1, marginLeft: space[3] }}>
              <Text variant="headline">{s.title}</Text>
              <Text variant="footnote" style={{ marginTop: space[1] }}>{s.reason}</Text>
              {s.detail ? <Text variant="footnote" style={{ color: colors.success, marginTop: space[1] }}>{s.detail}</Text> : null}
              <Pressable
                onPress={() => onAction(s.action)}
                accessibilityRole="button"
                accessibilityLabel={s.cta}
                className="self-start rounded-full bg-navy-600 border border-navy-500 active:opacity-80"
                style={{ minHeight: 44, justifyContent: "center", marginTop: space[2], paddingHorizontal: space[4], paddingVertical: space[2] }}
              >
                <Text variant="subhead" maxFontSizeMultiplier={2.4} style={{ color: colors.primary, fontWeight: "600" }}>{s.cta}</Text>
              </Pressable>
            </View>
          </View>
        </Card>
      ))}
    </View>
  );
}
