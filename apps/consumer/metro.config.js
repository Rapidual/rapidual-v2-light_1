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

// 4. Run a module the first time something needs it, not all of them at launch. React Native's own default.
const transformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const options = (await transformOptions?.(...args)) ?? {};
  return { ...options, transform: { ...options.transform, inlineRequires: true } };
};

// Only the UI tests set this. It gives a web build stand-ins for the map and the card sheet.
if (process.env.RAPIDUAL_UI_TEST === "1") require("../../e2e/ui/web/metro.js")(config);

module.exports = withNativeWind(config, { input: "./global.css" });
