import type { ExpoConfig, ConfigContext } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Rapidual Driver",
  owner: "rapidual",
  slug: "rapidual-driver",
  scheme: "rapidualdriver",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  // SDK 56 always enables the New Architecture, and splash lives on the plugin below.
  icon: "./assets/icon.png",
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.rapidual.driver",
    infoPlist: {
      NSLocationWhenInUseUsageDescription: "Rapidual Driver uses your location to navigate the route and order stops.",
      NSLocationAlwaysAndWhenInUseUsageDescription: "Rapidual Driver tracks the route while you drive so customers see live ETAs.",
      NSCameraUsageDescription: "Rapidual Driver uses the camera to scan bag QR codes and take chain-of-custody photos.",
      UIBackgroundModes: ["location", "fetch"],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: "com.rapidual.driver",
    adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#0A1124" },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA"],
  },
  web: { bundler: "metro", output: "static", favicon: "./assets/favicon.png" },
  runtimeVersion: { policy: "appVersion" },
  updates: { fallbackToCacheTimeout: 0 },
  plugins: [
    "expo-router",
    "expo-secure-store",
    ["expo-splash-screen", { image: "./assets/splash.png", resizeMode: "contain", backgroundColor: "#0A1124" }],
    ["expo-image-picker", { photosPermission: "Capture chain-of-custody photos." }],
    ["expo-camera", { cameraPermission: "Scan bag QR codes and take chain-of-custody photos.", recordAudioAndroid: false }],
    [
      "expo-location",
      {
        locationWhenInUsePermission: "Navigate the route and order stops.",
        locationAlwaysAndWhenInUsePermission: "Share live location with customers while you drive.",
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    ["@rnmapbox/maps", { RNMapboxMapsDownloadToken: process.env.MAPBOX_DOWNLOAD_TOKEN ?? "" }],
    [
      "@sentry/react-native/expo",
      {
        url: "https://sentry.io/",
        organization: "rapidual",
        project: "driver",
        // Absent token → SENTRY_DISABLE_AUTO_UPLOAD baked in at prebuild, so EAS still succeeds.
        disableAutoUpload: !process.env.SENTRY_AUTH_TOKEN,
      },
    ],
  ],
  experiments: { typedRoutes: true, tsconfigPaths: true },
  extra: {
    eas: { projectId: "e3e34d47-e52a-42af-a6e2-766e0aa4650f" },
    sentryEnvironment: process.env.EAS_BUILD_PROFILE ?? "development",
  },
});
