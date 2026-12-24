import { palette, useTheme, type ColorScheme } from "@rapidual/ui";

/** The app's color names on top of the locked palette. Older names point at the same tokens. */
function build(scheme: ColorScheme) {
  const c = palette[scheme];
  return {
    ...c,
    inkMuted: c.ink2,
    inkFaint: c.ink3,
    background: c.bg,
    chip: c.surface2,
    border: c.line,
    orange: c.primary,
    orange400: c.primary,
    orange600: c.primaryPressed,
    navy950: scheme === "dark" ? "#070C18" : "#E8EDF4",
    navy900: c.bg,
    navy800: c.surface,
    navy700: c.surface,
    navy600: c.surface2,
    navy500: c.line,
    navy400: scheme === "dark" ? "#3D5278" : "#C5CEDA",
  };
}
export type AppColors = ReturnType<typeof build>;
const COLORS: Record<ColorScheme, AppColors> = { light: build("light"), dark: build("dark") };

/** Colors for icons and native props. Classes follow the theme on their own. */
export const useColors = (): AppColors => COLORS[useTheme().scheme];

const MAP_STYLE = { light: "mapbox://styles/mapbox/light-v11", dark: "mapbox://styles/mapbox/navigation-night-v1" } as const;
export const useMapStyle = () => MAP_STYLE[useTheme().scheme];
