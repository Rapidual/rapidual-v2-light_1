import { palette } from "@rapidual/ui";

/** Light customer theme. Legacy keys point at the locked navy tokens. */
const c = palette.light;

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
  navy950: "#E8EDF4",
  navy900: c.bg,
  navy800: c.surface,
  navy700: c.surface,
  navy600: c.surface2,
  navy500: c.line,
  navy400: "#C5CEDA",
  orange: c.primary,
  orange400: c.primary,
  orange600: c.primaryPressed,
  inkMuted: c.ink2,
  inkFaint: c.ink3,
  success: "#0E7A4B",
  warning: "#B45309",
  background: c.bg,
  chip: c.surface2,
  border: c.line,
} as const;

export const MAP_STYLE_URL = "mapbox://styles/mapbox/light-v11";
