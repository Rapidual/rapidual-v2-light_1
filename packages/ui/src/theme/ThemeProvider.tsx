import { createContext, useContext, type ReactNode } from "react";
import { palette, type ColorScheme, type ThemeColors } from "./tokens";

const ThemeContext = createContext<{ scheme: ColorScheme; colors: ThemeColors }>({
  scheme: "light",
  colors: palette.light,
});

export function ThemeProvider({
  scheme,
  children,
}: {
  scheme: ColorScheme;
  children: ReactNode;
}) {
  return (
    <ThemeContext.Provider value={{ scheme, colors: palette[scheme] }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
