module.exports = {
  preset: "jest-expo",
  // The B-211 harness shares one React act scope across cases and the later
  // cases then never mount. CI runs it one case per process (B211_ISOLATED).
  // src/lib tests run in Vitest.
  testPathIgnorePatterns: [
    "/node_modules/",
    "<rootDir>/src/lib/.*\\.test\\.ts$",
    ...(process.env.B211_ISOLATED ? [] : ["<rootDir>/__tests__/b211-"]),
  ],
  setupFilesAfterEnv: ["<rootDir>/jest.setup.js"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    "^@rapidual/ui$": "<rootDir>/../../packages/ui/src",
    "^@rapidual/shared$": "<rootDir>/../../packages/shared/src",
    "^@rapidual/utils$": "<rootDir>/../../packages/utils/src",
    "^@rapidual/logistics-engine$": "<rootDir>/../../packages/logistics-engine/src",
    "\\.(css)$": "<rootDir>/jest.empty.js",
  },
  transformIgnorePatterns: [
    "node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|react-native-reanimated|nativewind|react-native-css-interop|@rnmapbox|@rapidual/.*))",
  ],
};
