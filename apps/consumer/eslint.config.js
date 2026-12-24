const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["node_modules/**", ".expo/**", "dist/**", "web-build/**", "android/**", "ios/**", "coverage/**"],
  },
  {
    files: ["**/__tests__/**/*.{js,jsx,ts,tsx}", "jest.setup.js", "jest.config.js", "jest.*.js"],
    languageOptions: {
      globals: {
        describe: "readonly",
        it: "readonly",
        test: "readonly",
        expect: "readonly",
        jest: "readonly",
        beforeEach: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        afterAll: "readonly",
      },
    },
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
      // Hydration effects, Date.now ETAs, and the Stripe gate's try/catch are
      // existing patterns. These React Compiler rules stay off until those
      // screens are rewritten.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/purity": "off",
      "react-hooks/error-boundaries": "off",
    },
  },
]);
