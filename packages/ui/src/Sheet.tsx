import { View, type ViewProps } from "react-native";
import type { ReactNode } from "react";
import { useTheme } from "./theme/ThemeProvider";
import { radius } from "./theme/tokens";

/** Visual chrome for a bottom sheet: surface, 28pt top radius, 36×5 handle. */
export function Sheet({
  children,
  className = "",
  style,
  ...rest
}: ViewProps & { children?: ReactNode }) {
  const { colors, scheme } = useTheme();
  return (
    <View
      accessibilityViewIsModal
      className={`bg-surface ${scheme === "dark" ? "border-t border-line" : ""} ${className}`}
      style={[{
        borderTopLeftRadius: radius.sheet,
        borderTopRightRadius: radius.sheet,
        backgroundColor: colors.surface,
      }, style]}
      {...rest}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="self-center bg-line"
        style={{ width: 36, height: 5, borderRadius: 3, marginTop: 8, marginBottom: 4 }}
      />
      {children}
    </View>
  );
}
