const palette = require("./palette.json");

/**
 * Semantic NativeWind colors for one scheme.
 * Legacy `navy-*` and `orange-*` names point at these tokens so screens that
 * have not moved to semantic classes still pick up the locked brand.
 */
function themeExtendColors(scheme) {
  const c = palette[scheme === "dark" ? "dark" : "light"];
  const success = scheme === "dark" ? "#34D399" : "#0E7A4B";
  const warning = scheme === "dark" ? "#FDBA74" : "#B45309";
  return {
    bg: c.bg,
    surface: { DEFAULT: c.surface, 2: c.surface2 },
    line: c.line,
    ink: { DEFAULT: c.ink, 2: c.ink2, 3: c.ink3, muted: c.ink2, faint: c.ink3 },
    primary: { DEFAULT: c.primary, pressed: c.primaryPressed, soft: c.primarySoft },
    "on-primary": c.onPrimary,
    accent: c.accent,
    "on-accent": c.onAccent,
    danger: c.danger,
    info: c.info,
    success,
    warning,
    navy: {
      950: scheme === "dark" ? "#070C18" : "#E8EDF4",
      900: c.bg,
      800: c.surface,
      700: c.surface,
      600: c.surface2,
      500: c.line,
      400: scheme === "dark" ? "#3D5278" : "#C5CEDA",
    },
    orange: {
      DEFAULT: c.primary,
      400: c.primary,
      500: c.primary,
      600: c.primaryPressed,
      700: c.primaryPressed,
    },
  };
}

module.exports = { themeExtendColors };
