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
  // icon-tinted-opaque.png is an unused fallback if the tinted icon renders on white.
  icon: "./assets/icon.png",
  ios: {
    icon: {
      light: "./assets/icon.png",
      dark: "./assets/icon-dark.png",
      tinted: "./assets/icon-tinted.png",
    },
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
    adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#162B4A" },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA", "POST_NOTIFICATIONS"],
  },
  web: { bundler: "metro", output: "static", favicon: "./assets/favicon.png" },
  runtimeVersion: { policy: "appVersion" },
  updates: { fallbackToCacheTimeout: 0 },
  plugins: [
    "expo-router",
    "expo-secure-store",
    ["expo-splash-screen", {
      image: "./assets/splash-light.png",
      backgroundColor: "#F5F7FA",
      resizeMode: "contain",
      imageWidth: 200,
      dark: { image: "./assets/splash-dark.png", backgroundColor: "#0B1220" },
    }],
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
    ["expo-notifications", { color: "#FF6B2C", defaultChannel: "default" }],
    ["@rnmapbox/maps", { RNMapboxMapsDownloadToken: process.env.MAPBOX_DOWNLOAD_TOKEN ?? "" }],
  ],
  experiments: { typedRoutes: true, tsconfigPaths: true },
  extra: { eas: { projectId: "e3e34d47-e52a-42af-a6e2-766e0aa4650f" } },
});
