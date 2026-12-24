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
        "Rapidual uses your location to find your pickup address and show stores near you. If you drive with Rapidual, it also orders your stops.",
      // Asked only when an approved driver goes online. Customers never see it.
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "While you're online as a Rapidual driver, customers on your route see where you are and when you'll arrive. Sharing stops when you go offline.",
      NSCameraUsageDescription:
        "Rapidual uses the camera to photograph your bags. If you drive with Rapidual, it also scans bag tags.",
      UIBackgroundModes: ["location"],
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
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA", "POST_NOTIFICATIONS"],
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
    ["expo-camera", {
      cameraPermission: "Rapidual uses the camera to photograph your bags. If you drive with Rapidual, it also scans bag tags.",
      microphonePermission: false,
      recordAudioAndroid: false,
    }],
    ["expo-location", {
      locationWhenInUsePermission: "Rapidual uses your location to find your pickup address and show stores near you. If you drive with Rapidual, it also orders your stops.",
      locationAlwaysAndWhenInUsePermission: "While you're online as a Rapidual driver, customers on your route see where you are and when you'll arrive. Sharing stops when you go offline.",
      isIosBackgroundLocationEnabled: true,
      isAndroidBackgroundLocationEnabled: true,
      isAndroidForegroundServiceEnabled: true,
    }],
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
