const palette = require("./palette.json");

/** Colors a scheme adds to the locked palette. */
const EXTRA = {
  light: { success: "#0E7A4B", warning: "#B45309", navy950: "#E8EDF4", navy400: "#C5CEDA", dangerSoft: "#FDECEC" },
  dark: { success: "#34D399", warning: "#FDBA74", navy950: "#070C18", navy400: "#3D5278", dangerSoft: "#3A1717" },
};

const kebab = (key) => key.replace(/[A-Z0-9]+/g, (c) => `-${c.toLowerCase()}`);
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

/** One CSS variable for each color, as "r g b" so a class can add opacity. ThemeProvider sets these. */
function themeVariables(scheme) {
  const colors = { ...palette[scheme], ...EXTRA[scheme] };
  return Object.fromEntries(Object.entries(colors).map(([key, hex]) => [`--${kebab(key)}`, channels(hex)]));
}

/**
 * Semantic NativeWind colors. Each class reads a variable, so one build has a
 * light and a dark theme and a screen follows the ThemeProvider around it.
 * Legacy `navy-*` and `orange-*` names point at the same tokens.
 */
function themeExtendColors() {
  const c = (key) => `rgb(var(--${kebab(key)}) / <alpha-value>)`;
  return {
    bg: c("bg"),
    surface: { DEFAULT: c("surface"), 2: c("surface2") },
    line: c("line"),
    ink: { DEFAULT: c("ink"), 2: c("ink2"), 3: c("ink3"), muted: c("ink2"), faint: c("ink3") },
    primary: { DEFAULT: c("primary"), pressed: c("primaryPressed"), soft: c("primarySoft") },
    "on-primary": c("onPrimary"),
    accent: c("accent"),
    "on-accent": c("onAccent"),
    danger: { DEFAULT: c("danger"), soft: c("dangerSoft") },
    info: c("info"),
    success: c("success"),
    warning: c("warning"),
    navy: { 950: c("navy950"), 900: c("bg"), 800: c("surface"), 700: c("surface"), 600: c("surface2"), 500: c("line"), 400: c("navy400") },
    orange: { DEFAULT: c("primary"), 400: c("primary"), 500: c("primary"), 600: c("primaryPressed"), 700: c("primaryPressed") },
  };
}

module.exports = { themeExtendColors, themeVariables };
