import { createContext, useContext, type ReactNode } from "react";
import { View } from "react-native";
import { vars } from "nativewind";
import { themeVariables } from "./tailwind-colors.cjs";
import { palette, type ColorScheme, type ThemeColors } from "./tokens";

const ThemeContext = createContext<{ scheme: ColorScheme; colors: ThemeColors }>({
  scheme: "light",
  colors: palette.light,
});

const VARIABLES = { light: vars(themeVariables("light")), dark: vars(themeVariables("dark")) };

/** Sets the theme for everything inside: useTheme() colors, and every color class. Themes can nest. */
export function ThemeProvider({
  scheme,
  children,
}: {
  scheme: ColorScheme;
  children: ReactNode;
}) {
  return (
    <ThemeContext.Provider value={{ scheme, colors: palette[scheme] }}>
      <View style={[{ flex: 1 }, VARIABLES[scheme]]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
