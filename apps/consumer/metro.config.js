// Monorepo-aware Metro config for Expo + pnpm workspaces + NativeWind.
const { withNativeWind } = require("nativewind/metro");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

// Expo's own config, plus an id in each bundle so a crash can be matched to its source.
// `withSentryConfig` is the plain React Native version and breaks `expo export`.
const config = getSentryExpoConfig(projectRoot, { includeWebReplay: false });

// 1. Watch the whole monorepo so changes in packages/* hot-reload.
config.watchFolders = [workspaceRoot];

// 2. Resolve deps from app first, then workspace root.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// 3. pnpm strict layout: don't walk up the tree hunting for modules.
config.resolver.disableHierarchicalLookup = true;

module.exports = withNativeWind(config, { input: "./global.css" });
