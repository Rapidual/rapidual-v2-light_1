import { createContext, useContext, type ReactNode } from "react";
import { View } from "react-native";
import { vars } from "nativewind";
import { themeVariables } from "./tailwind-colors.cjs";
import { palette, type ColorScheme, type ThemeColors } from "./tokens";

const ThemeContext = createContext<{ scheme: ColorScheme; colors: ThemeColors; roomy: boolean }>({
  scheme: "light",
  colors: palette.light,
  roomy: false,
});

const VARIABLES = { light: vars(themeVariables("light")), dark: vars(themeVariables("dark")) };

/** Sets the theme for everything inside: useTheme() colors, and every color class. Themes can nest. */
export function ThemeProvider({
  scheme,
  roomy = false,
  children,
}: {
  scheme: ColorScheme;
  /** Bigger buttons, for people wearing gloves or standing at a door. */
  roomy?: boolean;
  children: ReactNode;
}) {
  return (
    <ThemeContext.Provider value={{ scheme, colors: palette[scheme], roomy }}>
      <View style={[{ flex: 1 }, VARIABLES[scheme]]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
