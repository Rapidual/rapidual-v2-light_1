import { useState } from "react";
import { Pressable, ActivityIndicator, type PressableProps } from "react-native";
import { Text } from "./Text";
import { useTheme } from "./theme/ThemeProvider";
import { PRICE_ETA_MAX_FONT_SIZE } from "./theme/tokens";

type Variant = "primary" | "secondary" | "ghost" | "destructive";
type Size = "md" | "lg";

const LABEL: Record<Variant, string> = {
  primary: "text-on-primary font-semibold text-base",
  secondary: "text-ink font-semibold text-base",
  ghost: "text-primary font-semibold text-base",
  destructive: "text-on-primary font-semibold text-base",
};

export function Button({
  title,
  variant = "primary",
  size = "lg",
  loading = false,
  disabled = false,
  className = "",
  priceOrEta = false,
  ...rest
}: PressableProps & {
  title: string;
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  /** Cap the label at 2×. Use when the title is a price, ETA, or time window. */
  priceOrEta?: boolean;
}) {
  const { colors, scheme } = useTheme();
  // A style function next to className is dropped by NativeWind, and the fill with it.
  const [pressed, setPressed] = useState(false);
  const off = disabled || loading;
  const minHeight = scheme === "dark" ? (size === "md" ? 56 : 64) : size === "md" ? 44 : 56;
  const fill =
    variant === "primary" ? colors.primary : variant === "destructive" ? colors.danger : variant === "secondary" ? colors.surface2 : "transparent";
  const pressedFill =
    variant === "primary" ? colors.primaryPressed : variant === "destructive" ? colors.danger : variant === "secondary" ? colors.surface2 : "transparent";
  const spinner = variant === "ghost" || variant === "secondary" ? colors.primary : colors.onPrimary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rest.accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy: loading }}
      className={`flex-row items-center justify-center rounded-full px-5 ${
        variant === "secondary" ? "border border-line" : ""
      } ${variant === "ghost" ? "bg-transparent" : ""} ${off ? "opacity-50" : ""} ${className}`}
      disabled={off}
      {...rest}
      style={[
        { minHeight, backgroundColor: variant === "ghost" ? "transparent" : pressed && !off ? pressedFill : fill },
        typeof rest.style === "function" ? rest.style({ pressed }) : rest.style,
      ]}
      onPressIn={(event) => {
        setPressed(true);
        rest.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        rest.onPressOut?.(event);
      }}
    >
      {loading ? (
        <ActivityIndicator color={spinner} />
      ) : (
        <Text
          className={LABEL[variant]}
          maxFontSizeMultiplier={priceOrEta ? PRICE_ETA_MAX_FONT_SIZE : undefined}
          style={{
            fontVariant: ["tabular-nums"],
            color: variant === "ghost" ? colors.primary : variant === "secondary" ? colors.ink : colors.onPrimary,
          }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}
