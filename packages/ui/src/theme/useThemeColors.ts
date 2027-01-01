import { useColorScheme } from "react-native";
import { darkColors, lightColors, type ThemeColors } from "./tokens";

/** Address and waitlist screens read the active scheme without the app ThemeProvider. */
export function useThemeColors(): ThemeColors {
  return useColorScheme() === "dark" ? darkColors : lightColors;
}
