// Brand locked 2026-12-10: navy #1B365D primary, yellow #FFC61E accent (sparingly).
import paletteJson from "./palette.json";

const dangerSoft = { light: "#FDECEC", dark: "#3A1717" } as const;

export const lightColors = { ...paletteJson.light, dangerSoft: dangerSoft.light };
export const darkColors: Record<keyof typeof lightColors, string> = {
  ...paletteJson.dark,
  dangerSoft: dangerSoft.dark,
};

export type ThemeColors = Record<keyof typeof lightColors, string>;
export type ColorScheme = "light" | "dark";

export const palette: Record<ColorScheme, ThemeColors> = {
  light: lightColors,
  dark: darkColors,
};

/** 4-pt spacing grid. Screen gutter is 20 (driver screens use 16). */
export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  14: 56,
} as const;

export const radius = {
  chip: 12,
  card: 18,
  hero: 24,
  sheet: 28,
} as const;

/**
 * SF Pro is the iOS system font. Sizes match Apple text styles at the default
 * Dynamic Type size. Do not load a custom font and do not set allowFontScaling
 * to false. Prices and ETAs use PRICE_ETA_MAX_FONT_SIZE.
 */
/** Cap for prices, ETAs, return dates, and time windows. */
export const PRICE_ETA_MAX_FONT_SIZE = 2;

/** Tab labels grow to this. Past it, four labels no longer fit; holding a tab shows it large, as iOS does. */
export const TAB_LABEL_MAX_FONT_SIZE = 1.5;

export const typeScale = {
  display: { fontSize: 34, lineHeight: 41, fontWeight: "700" as const },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: "700" as const },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: "700" as const },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" as const },
  body: { fontSize: 17, lineHeight: 22, fontWeight: "400" as const },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: "400" as const },
  subhead: { fontSize: 15, lineHeight: 20, fontWeight: "400" as const },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: "500" as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: "500" as const },
  metric: { fontSize: 44, lineHeight: 48, fontWeight: "700" as const },
  eta: { fontSize: 28, lineHeight: 32, fontWeight: "600" as const },
} as const;

/**
 * How far each style grows at the largest text size. These are Apple's own
 * limits: body text about triples, and a large title less than doubles, so a
 * heading still fits a phone. Android and iOS both follow them.
 */
export const maxGrowth: Record<keyof typeof typeScale, number> = {
  display: 60 / 34,
  title1: 58 / 28,
  title2: 56 / 22,
  headline: 53 / 17,
  body: 53 / 17,
  callout: 51 / 16,
  subhead: 49 / 15,
  footnote: 44 / 13,
  caption: 43 / 12,
  metric: 1.6,
  eta: PRICE_ETA_MAX_FONT_SIZE,
};
