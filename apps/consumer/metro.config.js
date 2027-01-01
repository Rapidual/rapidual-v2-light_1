// Monorepo-aware Metro config for Expo + pnpm workspaces + NativeWind.
const { withNativeWind } = require("nativewind/metro");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const path = require("path");

// One name to set. Only a name that starts with EXPO_PUBLIC_ makes it into the app, so SENTRY_DSN is copied to that one.
if (!process.env.EXPO_PUBLIC_SENTRY_DSN && process.env.SENTRY_DSN) process.env.EXPO_PUBLIC_SENTRY_DSN = process.env.SENTRY_DSN;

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

// 5. The QR code library brings a whole CSS reader, for putting a drawn logo in the middle. Ours have no logo.
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) =>
  name === "react-native-svg/css" && /react-native-qrcode-svg/.test(context.originModulePath) ? { type: "empty" } : (resolve ?? context.resolveRequest)(context, name, platform);

// Only the UI tests set this. It gives a web build stand-ins for the map and the card sheet.
if (process.env.RAPIDUAL_UI_TEST === "1") require("../../e2e/ui/web/metro.js")(config);

module.exports = withNativeWind(config, { input: "./global.css" });
