import type { ExpoConfig, ConfigContext } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Rapidual Driver",
  slug: "rapidual-driver",
  scheme: "rapidual-driver",
  version: "1.2.0",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  icon: "./assets/icon.png",
  ios: {
    supportsTablet: false,
    bundleIdentifier: "com.rapidual.driver",
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        "While you're online, Rapidual uses your location to keep stop order honest and to share when you're close.",
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "While you're online, Rapidual uses your location to keep stop order honest and to share when you're close.",
      NSCameraUsageDescription: "Rapidual uses the camera to scan bag tags and take proof-of-delivery photos.",
      UIBackgroundModes: ["location"],
      ITSAppUsesNonExemptEncryption: false,
      LSApplicationQueriesSchemes: ["comgooglemaps", "waze", "maps"],
    },
  },
  android: {
    package: "com.rapidual.driver",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#1B365D",
    },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA"],
  },
  web: {
    bundler: "metro",
    output: "single",
    favicon: "./assets/favicon.png",
  },
  plugins: [
    "expo-router",
    ["expo-secure-store", { faceIDPermission: false }],
    [
      "expo-camera",
      {
        cameraPermission: "Rapidual uses the camera to scan bag tags and take proof-of-delivery photos.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    [
      "expo-location",
      {
        locationWhenInUsePermission: "While you're online, Rapidual uses your location to keep stop order honest and to share when you're close.",
        locationAlwaysAndWhenInUsePermission: "While you're online, Rapidual uses your location to keep stop order honest and to share when you're close.",
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/splash-dark.png",
        backgroundColor: "#0B1220",
        resizeMode: "contain",
        imageWidth: 200,
      },
    ],
  ],
  experiments: { typedRoutes: true, tsconfigPaths: true },
});
