import { Pressable, ActivityIndicator, type PressableProps } from "react-native";
import { Text } from "./Text";
import { useTheme } from "./theme/ThemeProvider";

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
  labelMaxFontSizeMultiplier,
  ...rest
}: PressableProps & {
  title: string;
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  /** Cap scaling on buttons whose label is a price or ETA. Body copy stays uncapped. */
  labelMaxFontSizeMultiplier?: number;
}) {
  const { colors, scheme } = useTheme();
  const off = disabled || loading;
  const minHeight = size === "md" ? 44 : scheme === "dark" ? 64 : 56;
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
      style={({ pressed }) => ({
        minHeight,
        backgroundColor: variant === "ghost" ? "transparent" : pressed && !off ? pressedFill : fill,
      })}
      disabled={off}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={spinner} />
      ) : (
        <Text
          className={LABEL[variant]}
          style={{
            fontVariant: ["tabular-nums"],
            color: variant === "ghost" ? colors.primary : variant === "secondary" ? colors.ink : colors.onPrimary,
          }}
          maxFontSizeMultiplier={labelMaxFontSizeMultiplier}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}
