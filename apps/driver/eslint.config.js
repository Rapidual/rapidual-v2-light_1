const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["node_modules/**", ".expo/**", "dist/**", "web-build/**", "android/**", "ios/**", "coverage/**"],
  },
  {
    settings: {
      "import/resolver": {
        typescript: { project: "./tsconfig.json" },
        node: true,
      },
    },
    rules: {
      // Apostrophes in existing copy. Escaping them would be a restyle.
      "react/no-unescaped-entities": "off",
      // Hydration effects and Date.now ETAs are existing patterns. These React
      // Compiler rules stay off until those screens are rewritten.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/purity": "off",
      "react-hooks/error-boundaries": "off",
    },
  },
]);
