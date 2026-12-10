import { useColorScheme } from "react-native";

/**
 * Semantic colors for new screens. A later theme change can retarget these
 * names; address, pin, and waitlist screens should not hard-code hex values.
 * Yellow (`accent`) is not used for text on light surfaces. Navy text on yellow
 * is `onAccent` when a later screen needs it.
 */
export const lightColors = {
  bg: "#F5F7FA",
  surface: "#FFFFFF",
  surface2: "#EEF1F6",
  line: "#D9DEE7",
  ink: "#101828",
  ink2: "#4A5568",
  ink3: "#5F6B7A",
  primary: "#1B365D",
  primaryPressed: "#162B4A",
  onPrimary: "#FFFFFF",
  primarySoft: "#E8EBEF",
  accent: "#FFC61E",
  onAccent: "#1B365D",
  danger: "#B3261E",
  dangerSoft: "#FDECEC",
  info: "#1F5FBF",
} as const;

export const darkColors: Record<keyof typeof lightColors, string> = {
  bg: "#0B1220",
  surface: "#121C2E",
  surface2: "#1A2740",
  line: "#2A3A57",
  ink: "#EEF2F8",
  ink2: "#B4BFD1",
  ink3: "#8C99AE",
  primary: "#8FB3E8",
  primaryPressed: "#A0BEEB",
  onPrimary: "#1B365D",
  primarySoft: "#162A4A",
  accent: "#FFC61E",
  onAccent: "#1B365D",
  danger: "#F2817A",
  dangerSoft: "#3A1717",
  info: "#7AA7F0",
};

export type ThemeColors = Record<keyof typeof lightColors, string>;

export function useThemeColors(): ThemeColors {
  return useColorScheme() === "dark" ? darkColors : lightColors;
}
