import { View, TextInput, type TextInputProps } from "react-native";
import { Text } from "./Text";
import { useTheme } from "./theme/ThemeProvider";

export function Input({
  label,
  error,
  className = "",
  ...rest
}: TextInputProps & { label?: string; error?: string }) {
  const { colors } = useTheme();
  return (
    <View className={`mb-4 ${className}`}>
      {label ? (
        <Text variant="label" className="mb-2">
          {label}
        </Text>
      ) : null}
      <TextInput
        placeholderTextColor={colors.ink3}
        selectionColor={colors.primary}
        accessibilityLabel={rest.accessibilityLabel ?? label}
        className={`bg-surface-2 border px-4 text-ink ${error ? "border-danger" : "border-line"}`}
        style={{ borderRadius: 12, minHeight: 56, fontSize: 17, lineHeight: 22 }}
        {...rest}
      />
      {error ? (
        <Text variant="footnote" className="text-danger mt-1" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
