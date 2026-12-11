import { View, type ViewProps } from "react-native";
import type { ReactNode } from "react";
import { useTheme } from "./theme/ThemeProvider";

type CardVariant = "surface" | "hero" | "outline" | "selected";

export function Card({
  children,
  className = "",
  elevated = false,
  variant = "surface",
  ...rest
}: ViewProps & { children: ReactNode; elevated?: boolean; variant?: CardVariant }) {
  const { colors, scheme } = useTheme();
  const radius = variant === "hero" ? 24 : 18;
  const selected = variant === "selected";
  const shadow =
    scheme === "light"
      ? {
          shadowColor: colors.ink,
          shadowOpacity: elevated || variant === "hero" ? 0.06 : 0,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: elevated || variant === "hero" ? 2 : 0,
        }
      : { elevation: 0 };
  const { style: styleProp, ...viewProps } = rest;
  return (
    <View
      className={`border p-4 ${
        selected ? "bg-primary-soft border-primary" : "bg-surface border-line"
      } ${className}`}
      style={[{ borderRadius: radius, borderWidth: selected ? 2 : 1 }, shadow, styleProp]}
      {...viewProps}
    >
      {children}
    </View>
  );
}
