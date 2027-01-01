const { themeExtendColors, themeVariables } = require("../../packages/ui/src/theme/tailwind-colors.cjs");

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    "../../packages/ui/src/**/*.{ts,tsx}",
  ],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: themeExtendColors(),
      borderRadius: { xl: "16px", "2xl": "22px", "3xl": "28px" },
      fontFamily: { sans: ["System"] },
    },
  },
  // The light theme, for anything drawn outside a ThemeProvider.
  plugins: [({ addBase }) => addBase({ ":root": themeVariables("light") })],
};
