import { useState } from "react";
import { Pressable, ActivityIndicator, type PressableProps } from "react-native";
import { Text } from "./Text";
import { felt } from "./feel";
import { useTheme } from "./theme/ThemeProvider";
import { PRICE_ETA_MAX_FONT_SIZE } from "./theme/tokens";

type Variant = "primary" | "secondary" | "ghost" | "destructive";
type Size = "md" | "lg";

const LABEL: Record<Variant, string> = {
  primary: "text-on-primary",
  secondary: "text-ink",
  ghost: "text-primary",
  destructive: "text-on-primary",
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
  const { colors, roomy } = useTheme();
  // A style function next to className is dropped by NativeWind, and the fill with it.
  const [pressed, setPressed] = useState(false);
  const off = disabled || loading;
  const minHeight = roomy ? (size === "md" ? 56 : 64) : size === "md" ? 44 : 56;
  const fill =
    variant === "primary" ? colors.primary : variant === "destructive" ? colors.danger : variant === "secondary" ? colors.surface2 : "transparent";
  const pressedFill =
    variant === "primary" ? colors.primaryPressed : variant === "destructive" ? colors.danger : variant === "secondary" ? colors.surface2 : "transparent";
  // A disabled button is a flat gray with a label you can still read. Fading the whole button hid the label on dark.
  const asleep = disabled && !loading;
  const spinner = variant === "ghost" || variant === "secondary" ? colors.primary : colors.onPrimary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rest.accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy: loading }}
      className={`flex-row items-center justify-center px-5 py-2 ${
        variant === "secondary" ? "border border-line" : ""
      } ${variant === "ghost" ? "bg-transparent" : ""} ${className}`}
      disabled={off}
      {...rest}
      onPress={(event) => {
        // The button that moves things along is one you can feel. The quieter ones stay quiet.
        if (variant === "primary" || variant === "destructive") felt();
        rest.onPress?.(event);
      }}
      style={[
        // Never wider than its row, so a long label wraps at large text instead of running off the screen.
        // Half the tallest one-line button. A label that wraps at large text sizes keeps corners, not a circle.
        { minHeight, maxWidth: "100%", borderRadius: 32, backgroundColor: variant === "ghost" ? "transparent" : asleep ? colors.surface2 : pressed && !off ? pressedFill : fill },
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
          variant="headline"
          className={LABEL[variant]}
          maxFontSizeMultiplier={priceOrEta ? PRICE_ETA_MAX_FONT_SIZE : undefined}
          style={{
            fontVariant: ["tabular-nums"],
            textAlign: "center",
            flexShrink: 1,
            color: asleep ? colors.ink3 : variant === "ghost" ? colors.primary : variant === "secondary" ? colors.ink : colors.onPrimary,
          }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}
