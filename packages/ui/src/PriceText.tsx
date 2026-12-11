import type { ComponentProps } from "react";
import { Text } from "./Text";
import { PRICE_ETA_MAX_FONT_SIZE } from "./theme/tokens";

type TextProps = ComponentProps<typeof Text>;

/** Price copy. Scales with Dynamic Type only up to 2×, and can wrap under its label. */
export function PriceText({ style, ...rest }: TextProps) {
  return (
    <Text
      {...rest}
      maxFontSizeMultiplier={PRICE_ETA_MAX_FONT_SIZE}
      style={[{ fontVariant: ["tabular-nums"] }, style]}
    />
  );
}

/** ETA, return date, and pickup-window copy. Same 2× cap as prices. */
export function EtaText({ variant = "eta", style, ...rest }: TextProps) {
  return (
    <Text
      variant={variant}
      {...rest}
      maxFontSizeMultiplier={PRICE_ETA_MAX_FONT_SIZE}
      style={[{ fontVariant: ["tabular-nums"] }, style]}
    />
  );
}
