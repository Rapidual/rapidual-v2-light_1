const { themeExtendColors } = require("../../packages/ui/src/theme/tailwind-colors.cjs");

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
      colors: themeExtendColors("light"),
      borderRadius: { xl: "16px", "2xl": "22px", "3xl": "28px" },
      fontFamily: { sans: ["System"] },
    },
  },
  plugins: [],
};
