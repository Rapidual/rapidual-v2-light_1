import type { ExpoConfig, ConfigContext } from "expo/config";

/**
 * Rapidual Consumer — Expo config.
 * Brand: navy #1B365D. The customer app is light.
 * icon-tinted-opaque.png is an unused fallback if the tinted icon's
 * transparent background is filled white at prebuild.
 */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Rapidual",
  owner: "rapidual",
  slug: "rapidual-consumer",
  scheme: "rapidual",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  icon: "./assets/icon.png",
  ios: {
    icon: {
      light: "./assets/icon.png",
      dark: "./assets/icon-dark.png",
      tinted: "./assets/icon-tinted.png",
    },
    // iPhone only. An iPad still runs it in a phone-size window.
    supportsTablet: false,
    bundleIdentifier: "com.rapidual.consumer",
    usesAppleSignIn: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        "Rapidual uses your location to show nearby routes and track your laundry pickup and re-delivery.",
      NSCameraUsageDescription:
        "Rapidual uses the camera to capture chain-of-custody photos of your bags.",
      NSPhotoLibraryUsageDescription:
        "Rapidual lets you attach photos of your laundry bags for chain-of-custody records.",
      NSCalendarsUsageDescription: "Add your Rapidual pickup to your calendar.",
      NSCalendarsFullAccessUsageDescription: "Add your Rapidual pickup to your calendar.",
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: "com.rapidual.consumer",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#1B365D",
    },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "CAMERA", "POST_NOTIFICATIONS"],
  },
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/favicon.png",
  },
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
    "expo-apple-authentication",
    ["expo-image-picker", { photosPermission: "Allow Rapidual to attach bag photos." }],
    ["expo-location", { locationWhenInUsePermission: "Show nearby routes and track deliveries." }],
    ["expo-notifications", { color: "#1B365D", defaultChannel: "default" }],
    [
      "@rnmapbox/maps",
      {
        // Pulled from env at build time; never committed.
        RNMapboxMapsDownloadToken: process.env.MAPBOX_DOWNLOAD_TOKEN ?? "",
      },
    ],
    [
      "@stripe/stripe-react-native",
      // Apple Pay merchant (merchant.com.rapidual) is registered but not yet linked to the bundle ID;
      // add merchantIdentifier back once it is linked in the Apple Developer portal.
      { enableGooglePay: true },
    ],
  ],
  experiments: { typedRoutes: true, tsconfigPaths: true },
  extra: {
    eas: { projectId: "f30c6904-3812-4f8d-be4e-e50764703162" },
  },
});
