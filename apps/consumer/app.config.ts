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
const collected = (type: string, ...purposes: string[]) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: purposes.length > 0 ? purposes : [FUNCTIONALITY],
});

// The same copy metro.config.js makes. Whichever is read first, both see it.
if (!process.env.EXPO_PUBLIC_SENTRY_DSN && process.env.SENTRY_DSN) process.env.EXPO_PUBLIC_SENTRY_DSN = process.env.SENTRY_DSN;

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
    // Words typed in Shop. Stores learn what nobody has, never who asked.
    collected("SearchHistory", "NSPrivacyCollectedDataTypePurposeAnalytics"),
    // Stripe's card sheet tells Stripe how it was used, tied to the payment.
    collected("ProductInteraction", "NSPrivacyCollectedDataTypePurposeAnalytics", FUNCTIONALITY),
    collected("CustomerSupport"),
    collected("UserID"),
    // The push token.
    collected("DeviceID"),
    // Wash preferences, delivery notes, and ratings.
    collected("OtherUserContent"),
    // A driver's car, plate, and the dates their license and insurance run out.
    collected("OtherDataTypes"),
  ],
};

/**
 * Rapidual Consumer — Expo config.
 * Brand mark: navy #0B2545, gold #FFC61E, white arrows. The customer app is light.
 * icon-tinted.png is opaque grayscale. Expo fills leftover tinted transparency with white.
 */
const NEEDED = ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY", "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY", "EXPO_PUBLIC_MAPBOX_TOKEN", "MAPBOX_DOWNLOAD_TOKEN"];

/** Builds people outside the team can end up with. */
const STORE_PROFILES = ["production", "testflight", "preview"];
const FOR_PEOPLE = STORE_PROFILES.includes(process.env.EAS_BUILD_PROFILE ?? "");

/**
 * Stops a store build that couldn't work: no server, no payments, or real money in
 * TestFlight. Says the names, never the values. Runs only on Expo's build machines.
 */
export function checkBuild(env: Record<string, string | undefined>): void {
  const profile = env.EAS_BUILD_PROFILE ?? "";
  if (env.EAS_BUILD !== "true" || !STORE_PROFILES.includes(profile)) return;
  const missing = NEEDED.filter((name) => !env[name]?.trim() || env[name]?.startsWith("YOUR_"));
  if (missing.length > 0) throw new Error(`This build needs ${missing.join(", ")}. Add them in Expo under Environment variables.`);
  if (profile !== "production" && !env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_test_")) {
    throw new Error("EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY must be a pk_test_ key for this build, so nobody testing is charged.");
  }
}
checkBuild(process.env);

const CAMERA_REASON =
  "Rapidual uses the camera for photos of your bags, a problem you report, products you sell, or a driver application. Drivers and WashHQ staff also scan bag tags, and stores scan barcodes.";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Rapidual",
  owner: "rapidual",
  slug: "rapidual-consumer",
  scheme: "rapidual",
  // The build number goes up on its own: eas.json, autoIncrement.
  version: "1.3.0",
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
    // rapidual.com/r/CODE and /store/NAME open here. Which pages is in apps/web/public/.well-known/apple-app-site-association.
    // The build needs Associated Domains on the App ID. eas build turns it on when you sign in to Apple as it asks.
    associatedDomains: ["applinks:rapidual.com", "applinks:www.rapidual.com"],
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        "While you're online as a Rapidual driver, your location puts your stops in order and shows customers when you're close. Sharing stops when you go offline. Ordering never asks for it.",
      // The app never asks for "Always". The location library has code for it, so Apple wants a reason anyway.
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "While you're online as a Rapidual driver, your location puts your stops in order and shows customers when you're close. Sharing stops when you go offline. Ordering never asks for it.",
      NSCameraUsageDescription:
        CAMERA_REASON,
      UIBackgroundModes: ["location"],
      ITSAppUsesNonExemptEncryption: false,
      // Every address is https. The second one is Expo's own default, for a developer's computer and our simulator tests.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
    },
    privacyManifests: { ...privacyManifest, NSPrivacyCollectedDataTypes: [...(privacyManifest.NSPrivacyCollectedDataTypes ?? []), ...crashData()] },
  },
  android: {
    package: "com.rapidual.consumer",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#0B2545",
    },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA", "POST_NOTIFICATIONS"],
  },
  web: {
    bundler: "metro",
    // The UI tests serve one page for every address.
    output: process.env.RAPIDUAL_UI_TEST === "1" ? "single" : "static",
    favicon: "./assets/favicon.png",
  },
  runtimeVersion: { policy: "appVersion" },
  updates: { fallbackToCacheTimeout: 0 },
  plugins: [
    // iOS 27 won't open an app that doesn't have scenes. Expo 58 does this by itself, and this comes out then.
    ["expo-build-properties", { ios: { enableSceneSupport: true } }],
    // First, so it runs last and sees what the others added.
    ["../../plugins/withOnlyWhatWeUse.js", { store: FOR_PEOPLE }],
    // Before Sentry, so it can edit what Sentry's plugin adds. It skips uploading source maps
    // when there's no token, which would otherwise fail the build.
    "../../plugins/withSentrySkipUpload.js",
    ["@sentry/react-native/expo", { url: "https://sentry.io/", organization: "rapidual", project: "consumer" }],
    "expo-router",
    // The exp+ address is for a developer's phone. A build for anyone else doesn't answer to it.
    ["expo-dev-client", { addGeneratedScheme: !FOR_PEOPLE }],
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
      // Not false. That deletes the reason from the whole app, whoever else gave one, and iOS closes an app that opens the camera without it.
      cameraPermission: CAMERA_REASON,
      microphonePermission: false,
    }],
    ["expo-camera", {
      cameraPermission: CAMERA_REASON,
      microphonePermission: false,
      recordAudioAndroid: false,
    }],
    ["expo-location", {
      locationWhenInUsePermission: "While you're online as a Rapidual driver, your location puts your stops in order and shows customers when you're close. Sharing stops when you go offline. Ordering never asks for it.",
      locationAlwaysAndWhenInUsePermission: "While you're online as a Rapidual driver, your location puts your stops in order and shows customers when you're close. Sharing stops when you go offline. Ordering never asks for it.",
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
      // Off until merchant.com.rapidual is linked to the bundle ID in the Apple Developer portal. A build
      // that asks for it before then fails to sign. Then set EXPO_PUBLIC_APPLE_PAY=1 (src/lib/cardSheet.ts).
      { enableGooglePay: true, ...(process.env.EXPO_PUBLIC_APPLE_PAY === "1" ? { merchantIdentifier: "merchant.com.rapidual" } : {}) },
    ],
  ],
  experiments: { typedRoutes: true, tsconfigPaths: true },
  extra: {
    sentryEnvironment: process.env.EAS_BUILD_PROFILE ?? "development",
    eas: { projectId: "f30c6904-3812-4f8d-be4e-e50764703162" },
  },
});
