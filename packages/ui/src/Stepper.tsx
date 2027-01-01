import { Pressable, View } from "react-native";
import { felt } from "./feel";
import { Text } from "./Text";
import { useTheme } from "./theme/ThemeProvider";

/** Picks a small whole number. VoiceOver reads it as one control that goes up and down. */
export function Stepper({ value, min, max, onChange, label, noun, compact = false, testID }: {
  value: number; min: number; max: number; onChange: (next: number) => void;
  /** "How many bags did you send?" */
  label: string;
  /** "bag", or nothing for a bare number. */
  noun?: string;
  /** Beside a button, where there's less room. */
  compact?: boolean;
  testID: string;
}) {
  const { colors } = useTheme();
  const size = compact ? 44 : 52;
  const go = (next: number) => { if (next >= min && next <= max) { felt(); onChange(next); } };
  const End = ({ by, name }: { by: -1 | 1; name: string }) => {
    const off = by < 0 ? value <= min : value >= max;
    return (
      <Pressable
        testID={`${testID}-${by < 0 ? "less" : "more"}`}
        onPress={() => go(value + by)}
        disabled={off}
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ disabled: off }}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface2, opacity: off ? 0.4 : 1 }}
      >
        <Text variant="title2" maxFontSizeMultiplier={1.3}>{by < 0 ? "−" : "+"}</Text>
      </Pressable>
    );
  };
  return (
    <View
      testID={testID}
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min, max, now: value, text: noun ? `${value} ${noun}${value === 1 ? "" : "s"}` : String(value) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => go(value + (e.nativeEvent.actionName === "increment" ? 1 : -1))}
      className="flex-row items-center justify-center"
    >
      <End by={-1} name="Fewer" />
      <Text variant={compact ? "title2" : "title"} className={compact ? "mx-1 text-center" : "mx-6 text-center"} style={{ minWidth: compact ? 34 : 48 }} testID={`${testID}-value`}>{value}</Text>
      <End by={1} name="More" />
    </View>
  );
}
