import { ActivityIndicator, Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "@rapidual/ui";
import type { ThemeColors } from "@rapidual/ui";

export function FlowButton({
  title,
  onPress,
  disabled = false,
  loading = false,
  testID,
  accessibilityLabel,
  colors,
  tone = "primary",
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  testID: string;
  accessibilityLabel?: string;
  colors: ThemeColors;
  tone?: "primary" | "text";
}) {
  const off = disabled || loading;
  const primary = tone === "primary";
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={onPress}
      style={[
        styles.button,
        primary
          ? { backgroundColor: disabled && !loading ? colors.surface2 : colors.primary }
          : { backgroundColor: "transparent", minHeight: 44 },
      ]}
    >
      {loading ? <ActivityIndicator color={colors.onPrimary} /> : null}
      <Text
        style={{
          color: disabled && !loading ? colors.ink3 : primary ? colors.onPrimary : colors.primary,
          fontSize: 17,
          fontWeight: "600",
          marginLeft: loading ? 8 : 0,
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function BackButton({ onPress, colors, testID }: { onPress: () => void; colors: ThemeColors; testID: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={onPress}
      hitSlop={8}
      style={[styles.back, { backgroundColor: colors.surface }]}
    >
      <Text style={{ color: colors.ink, fontSize: 22 }}>‹</Text>
    </Pressable>
  );
}

export function screenStyle(colors: ThemeColors): StyleProp<ViewStyle> {
  return { flex: 1, backgroundColor: colors.bg };
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    paddingHorizontal: 20,
  },
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
});
