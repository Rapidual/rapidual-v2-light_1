import { palette, useTheme } from "@rapidual/ui";

/** WashHQ and Admin, which are always dark. Drive follows the phone, so it uses useColors() from "@/theme/tokens". */
const c = palette.dark;

export const colors = {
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
  navy950: "#070C18",
  navy900: c.bg,
  navy800: c.surface,
  navy700: c.surface,
  navy600: c.surface2,
  navy500: c.line,
  navy400: "#3D5278",
  orange: c.primary,
  orange400: c.primary,
  orange600: c.primaryPressed,
  inkMuted: c.ink2,
  inkFaint: c.ink3,
  success: "#34D399",
  warning: "#FDBA74",
  background: c.bg,
  chip: c.surface2,
  border: c.line,
} as const;

/** Mapbox's night driving style. Its streets stand out from the background, which dark-v11's barely do. */
export const MAP_STYLE_URL = "mapbox://styles/mapbox/navigation-night-v1";

/** Drive's map. The day version has darker streets than the customer's light map, for a phone in the sun. */
export const useDriveMapStyle = (): string => (useTheme().scheme === "dark" ? MAP_STYLE_URL : "mapbox://styles/mapbox/navigation-day-v1");
