/**
 * What the built app tells iOS and Apple, after every plugin has had its say. The config file alone doesn't show it:
 * a library can add a permission or a background mode of its own, and Apple rejects one the app doesn't use.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

interface Native { infoPlist: Record<string, unknown>; entitlements: Record<string, unknown> }
const app = join(__dirname, "..");
const native = (profile: string): Native => {
  const out = execFileSync(process.execPath, [join(app, "../../node_modules/expo/bin/cli"), "config", "--type", "introspect", "--json"], { cwd: app, encoding: "utf8", env: { ...process.env, EAS_BUILD_PROFILE: profile, CI: "1" }, maxBuffer: 1 << 24 });
  return (JSON.parse(out.slice(out.indexOf("{"))) as { _internal: { modResults: { ios: Native } } })._internal.modResults.ios;
};
const store = native("production"), developer = native("development");
const plist = store.infoPlist;

it("runs in the background for a driver's location and nothing else", () => {
  expect(plist.UIBackgroundModes).toEqual(["location"]);
  expect(developer.infoPlist.UIBackgroundModes).toEqual(["location"]);
});

it("asks for these and no more, and each says what Rapidual does with it", () => {
  const asks = Object.fromEntries(Object.entries(plist).filter(([k]) => /UsageDescription$/.test(k))) as Record<string, string>;
  const says: Record<string, RegExp> = {
    NSCameraUsageDescription: /photos of your bags.*scan bag tags/,
    NSPhotoLibraryUsageDescription: /photos you pick/,
    NSLocationWhenInUseUsageDescription: /online as a Rapidual driver.*stops when you go offline.*Ordering never asks/,
    // Never asked for. The location library has code for these two, and Apple turns away an upload with no words for them.
    NSLocationAlwaysAndWhenInUseUsageDescription: /online as a Rapidual driver/,
    NSMotionUsageDescription: /doesn't use your motion/,
    NSCalendarsUsageDescription: /adds your pickup to your calendar when you ask/,
    NSCalendarsWriteOnlyAccessUsageDescription: /can't see your other events/,
  };
  expect(Object.keys(asks).sort()).toEqual(Object.keys(says).sort());
  for (const [key, words] of Object.entries(says)) { expect(asks[key]).toMatch(words); expect(asks[key]).not.toMatch(/PRODUCT_NAME|Expo|\bapp needs\b/); }
});

it("tracks nobody, looks for nothing on the network, and has only standard encryption", () => {
  expect(plist).not.toHaveProperty("NSUserTrackingUsageDescription");
  expect(plist).not.toHaveProperty("NSBonjourServices");
  expect(plist.ITSAppUsesNonExemptEncryption).toBe(false);
  expect(plist.NSAppTransportSecurity).toMatchObject({ NSAllowsArbitraryLoads: false });
});

it("answers to Rapidual's own addresses, and to a developer's only in a developer's build", () => {
  const schemes = (n: Native) => (n.infoPlist.CFBundleURLTypes as { CFBundleURLSchemes: string[] }[]).flatMap((t) => t.CFBundleURLSchemes);
  expect(schemes(store)).toEqual(["rapidual", "com.rapidual.consumer"]);
  expect(schemes(developer).some((s) => s.startsWith("exp+"))).toBe(true);
  expect(store.entitlements).toMatchObject({ "com.apple.developer.associated-domains": ["applinks:rapidual.com", "applinks:www.rapidual.com"], "com.apple.developer.applesignin": ["Default"] });
  // Asking for Apple Pay before the merchant is set up stops the build from signing.
  expect(store.entitlements).not.toHaveProperty("com.apple.developer.in-app-payments");
});
