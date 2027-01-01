import { createContext, useContext, useMemo, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { vars } from "nativewind";
import { themeVariables } from "./tailwind-colors.cjs";
import { palette, type ColorScheme, type ThemeColors } from "./tokens";

interface Theme {
  scheme: ColorScheme;
  colors: ThemeColors;
  roomy: boolean;
  /** The screen, once for everyone. A listener in every line of text would be hundreds. */
  width: number;
  fontScale: number;
}

const ThemeContext = createContext<Theme>({
  scheme: "light",
  colors: palette.light,
  roomy: false,
  width: 390,
  fontScale: 1,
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
  const { width, fontScale } = useWindowDimensions();
  const theme = useMemo(() => ({ scheme, colors: palette[scheme], roomy, width, fontScale }), [scheme, roomy, width, fontScale]);
  return (
    <ThemeContext.Provider value={theme}>
      <View style={[{ flex: 1 }, VARIABLES[scheme]]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
