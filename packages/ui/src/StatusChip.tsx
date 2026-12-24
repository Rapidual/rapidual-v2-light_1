import { View } from "react-native";
import { Text } from "./Text";

export type StatusTone = "neutral" | "primary" | "accent" | "danger";

const TONE: Record<StatusTone, string> = {
  neutral: "bg-surface-2",
  primary: "bg-primary-soft",
  accent: "bg-accent",
  danger: "bg-surface-2 border border-danger",
};

const LABEL: Record<StatusTone, string> = {
  neutral: "text-ink-2",
  primary: "text-primary",
  accent: "text-on-accent",
  danger: "text-danger",
};

export function StatusChip({
  label,
  tone = "neutral",
  live = false,
}: {
  label: string;
  tone?: StatusTone;
  live?: boolean;
}) {
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={label}
      className={`self-start flex-row items-center rounded-2xl px-3 py-0.5 ${TONE[tone]}`}
      style={{ minHeight: 24 }}
    >
      {live ? <View className={`w-1.5 h-1.5 rounded-full mr-1.5 ${tone === "accent" ? "bg-on-accent" : "bg-primary"}`} /> : null}
      <Text variant="eyebrow" className={LABEL[tone]} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </View>
  );
}
