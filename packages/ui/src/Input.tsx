import { forwardRef } from "react";
import { View, TextInput, type TextInputProps } from "react-native";
import { Text } from "./Text";
import { useTheme } from "./theme/ThemeProvider";

export const Input = forwardRef<TextInput, TextInputProps & { label?: string; error?: string; className?: string }>(
  function Input({ label, error, className = "", ...rest }, ref) {
    const { colors } = useTheme();
    const labelId = rest.testID ? `${rest.testID}-label` : undefined;
    return (
      <View className={`mb-4 ${className}`}>
        {label ? (
          <Text variant="label" nativeID={labelId} className="mb-2">
            {label}
          </Text>
        ) : null}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.ink3}
          selectionColor={colors.primary}
          accessibilityLabel={rest.accessibilityLabel ?? label}
          accessibilityLabelledBy={labelId}
          accessibilityState={{ disabled: rest.editable === false }}
          className="bg-surface-2 px-4 text-ink"
          style={{
            borderRadius: 12,
            minHeight: 56,
            fontSize: 17,
            lineHeight: 22,
            // Several lines start at the top, off the border.
            ...(rest.multiline ? { paddingTop: 16, paddingBottom: 16, minHeight: 96, textAlignVertical: "top" as const } : null),
            borderWidth: 1.5,
            borderColor: error ? colors.danger : colors.ink3,
          }}
          {...rest}
        />
        {error ? (
          <View accessibilityRole="alert" className="flex-row items-center mt-1">
            <View
              className="items-center justify-center"
              style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: colors.danger }}
            >
              <Text allowFontScaling={false} style={{ color: colors.onPrimary, fontSize: 11, lineHeight: 14, fontWeight: "700" }}>!</Text>
            </View>
            <Text variant="footnote" className="text-danger ml-1 flex-1">
              {error}
            </Text>
          </View>
        ) : null}
      </View>
    );
  },
);
