import type { ExpoConfig, ConfigContext } from "expo/config";

/**
 * PrivacyInfo.xcprivacy. Two lists Apple checks:
 * - why the app and its libraries use certain iOS functions, and
 * - what the app collects. App Store Connect asks the same questions. Give the same answers there.
 *
 * __tests__/privacy-manifest.test.ts reads every library's own manifest and fails
 * if a reason is missing here, so an upgrade can't get the app rejected.
 * It lives in this file because Expo's config reader can't import another TypeScript file.
 * Mapbox and Stripe ship their own manifests inside their frameworks.
 */
const FUNCTIONALITY = "NSPrivacyCollectedDataTypePurposeAppFunctionality";
/** Tied to the account, used to run the service, and never used to track anyone. */
const collected = (type: string) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: [FUNCTIONALITY],
});

/** Only a build with crash reporting on collects this. It isn't tied to anyone. */
const crashData = () => (process.env.EXPO_PUBLIC_SENTRY_DSN ? [{ ...collected("CrashData"), NSPrivacyCollectedDataTypeLinked: false }] : []);

const privacyManifest: NonNullable<NonNullable<ExpoConfig["ios"]>["privacyManifests"]> = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp", NSPrivacyAccessedAPITypeReasons: ["C617.1", "0A2A.1", "3B52.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryDiskSpace", NSPrivacyAccessedAPITypeReasons: ["E174.1", "85F4.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime", NSPrivacyAccessedAPITypeReasons: ["35F9.1"] },
  ],
  NSPrivacyCollectedDataTypes: [
    collected("Name"),
    collected("EmailAddress"),
    collected("PhoneNumber"),
    collected("PhysicalAddress"),
    // A pickup pin, and an online driver's position.
    collected("PreciseLocation"),
    // Bags, problem reports, proof of delivery, and driver documents.
    collected("PhotosorVideos"),
    // Stripe collects the card. Rapidual keeps the brand, the last four digits, and Stripe's reference.
    collected("PaymentInfo"),
    collected("PurchaseHistory"),
    collected("CustomerSupport"),
    collected("UserID"),
    // The push token.
    collected("DeviceID"),
    // Wash preferences, delivery notes, and ratings.
    collected("OtherUserContent"),
  ],
};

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
  version: "1.0.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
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
        "Rapidual uses the camera for photos of your bags, a problem you report, products you sell, or a driver application. Drivers and WashHQ staff also scan bag tags.",
      UIBackgroundModes: ["location"],
      ITSAppUsesNonExemptEncryption: false,
    },
    privacyManifests: { ...privacyManifest, NSPrivacyCollectedDataTypes: [...(privacyManifest.NSPrivacyCollectedDataTypes ?? []), ...crashData()] },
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
    // First, so it can edit what Sentry's plugin adds. It skips uploading source maps
    // when there's no token, which would otherwise fail the build.
    "../../plugins/withSentrySkipUpload.js",
    ["@sentry/react-native/expo", { url: "https://sentry.io/", organization: "rapidual", project: "consumer" }],
    "expo-router",
    // False leaves the permission out. The app never asks for it.
    ["expo-secure-store", { faceIDPermission: false }],
    // Adding a pickup needs permission to write one event, never to read the calendar.
    ["expo-calendar", {
      calendarPermission: "Rapidual adds your pickup to your calendar when you ask it to.",
      writeOnlyCalendarPermission: "Rapidual adds your pickup to your calendar when you ask it to. It can't see your other events.",
      remindersPermission: false,
      writeOnlyAccess: true,
    }],
    ["expo-splash-screen", {
      image: "./assets/splash-light.png",
      backgroundColor: "#F5F7FA",
      resizeMode: "contain",
      imageWidth: 200,
      dark: { image: "./assets/splash-dark.png", backgroundColor: "#0B1220" },
    }],
    "expo-apple-authentication",
    ["expo-image-picker", {
      photosPermission: "Rapidual attaches the photos you pick to your order, your report, your driver application, or a product you sell.",
      cameraPermission: false,
      microphonePermission: false,
    }],
    ["expo-camera", {
      cameraPermission: "Rapidual uses the camera for photos of your bags, a problem you report, products you sell, or a driver application. Drivers and WashHQ staff also scan bag tags.",
      microphonePermission: false,
      recordAudioAndroid: false,
    }],
    ["expo-location", {
      locationWhenInUsePermission: "Rapidual uses your location to find your pickup address and show stores near you. If you drive with Rapidual, it also orders your stops.",
      locationAlwaysAndWhenInUsePermission: "While you're online as a Rapidual driver, customers on your route see where you are and when you'll arrive. Sharing stops when you go offline.",
      locationAlwaysPermission: false,
      // The location library contains motion code, so Apple requires a reason even though the app never asks.
      motionUsagePermission: "Rapidual doesn't use your motion activity.",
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
    sentryEnvironment: process.env.EAS_BUILD_PROFILE ?? "development",
    eas: { projectId: "f30c6904-3812-4f8d-be4e-e50764703162" },
  },
});
