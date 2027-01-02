import { palette, useTheme, type ColorScheme } from "@rapidual/ui";

/** Customer colors, light and dark. Legacy keys point at the locked navy tokens. */
const from = (c: (typeof palette)[ColorScheme], own: { navy950: string; navy400: string; success: string; warning: string; successSoft: string; owed: string; owedSoft: string; pending: string; route: string }) => ({
  bg: c.bg,
  surface: c.surface,
  surface2: c.surface2,
  line: c.line,
  ink: c.ink,
  ink2: c.ink2,
  ink3: c.ink3,
  primary: c.primary,
  primaryPressed: c.primaryPressed,
  onPrimary: c.onPrimary,
  primarySoft: c.primarySoft,
  accent: c.accent,
  onAccent: c.onAccent,
  danger: c.danger,
  info: c.info,
  navy900: c.bg,
  navy800: c.surface,
  navy700: c.surface,
  navy600: c.surface2,
  navy500: c.line,
  orange: c.primary,
  orange400: c.primary,
  orange600: c.primaryPressed,
  inkMuted: c.ink2,
  inkFaint: c.ink3,
  background: c.bg,
  chip: c.surface2,
  border: c.line,
  ...own,
});
export type AppColors = ReturnType<typeof from>;

const THEMES: Record<ColorScheme, AppColors> = {
  light: from(palette.light, { navy950: "#E8EDF4", navy400: "#C5CEDA", success: "#0B6B41", warning: "#B45309", successSoft: "#E5F6ED", owed: "#B3261E", owedSoft: "#FBE9E7", pending: "#92400E", route: "#1B365D" }),
  dark: from(palette.dark, { navy950: "#070C18", navy400: "#3D5278", success: "#34D399", warning: "#FDBA74", successSoft: "#0F2E25", owed: palette.dark.danger, owedSoft: palette.dark.dangerSoft, pending: palette.dark.accent, route: "#6B83B0" }),
};

/** The colors for where this is drawn. A screen read outside a component would be stuck in one theme. */
export const useColors = (): AppColors => THEMES[useTheme().scheme];

/** A StyleSheet for each theme, made once. */
export function themed<T>(make: (colors: AppColors) => T): () => T {
  const styles = { light: make(THEMES.light), dark: make(THEMES.dark) };
  return () => styles[useTheme().scheme];
}

const MAP_STYLES: Record<ColorScheme, string> = {
  light: "mapbox://styles/mapbox/light-v11",
  // Its streets stand out from the background, which dark-v11's barely do.
  dark: "mapbox://styles/mapbox/navigation-night-v1",
};
export const useMapStyle = (): string => MAP_STYLES[useTheme().scheme];
