import { expect, it } from "vitest";
import { CALLS, judge } from "./check-ios-app.mjs";

const plist = { UIBackgroundModes: ["location"], ITSAppUsesNonExemptEncryption: false, NSCameraUsageDescription: "Rapidual uses the camera for photos of your bags." };
const own = { NSPrivacyTracking: false, NSPrivacyTrackingDomains: [], NSPrivacyAccessedAPITypes: [{ NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1"] }] };
const app = (over = {}) => ({ plist, own, libs: [], calls: ["UserDefaults"], ...over });

it("passes an app that says what it does", () => expect(judge(app())).toEqual([]));
it("catches what a library slips in", () => {
  expect(judge(app({ plist: { ...plist, UIBackgroundModes: ["location", "fetch"] } }))[0]).toContain("location, fetch");
  expect(judge(app({ plist: { ...plist, NSBonjourServices: ["_expo._tcp"] } }))[0]).toContain("NSBonjourServices");
  expect(judge(app({ plist: { ...plist, NSCameraUsageDescription: "Allow $(PRODUCT_NAME) to access your camera" } }))[0]).toContain("NSCameraUsageDescription");
});
it("catches a missing manifest, a missing reason, and a library that tracks", () => {
  expect(judge(app({ own: null }))).toEqual(["There's no PrivacyInfo.xcprivacy in the app."]);
  expect(judge(app({ calls: ["UserDefaults", "DiskSpace"] }))).toEqual(["The program uses DiskSpace, and the manifest gives no reason."]);
  expect(judge(app({ libs: [{ at: "Ads.framework", manifest: { NSPrivacyTracking: true } }] }))[0]).toContain("Ads.framework");
});
it("knows each kind by the name the program calls", () => {
  const kinds = (names) => Object.entries(CALLS).filter(([, w]) => w.test(names)).map(([k]) => k);
  expect(kinds("_OBJC_CLASS_$_NSUserDefaults\n_fstat\n_mach_absolute_time\n_statfs\nactiveInputModes")).toEqual(["UserDefaults", "FileTimestamp", "SystemBootTime", "DiskSpace", "ActiveKeyboards"]);
  expect(kinds("_status\n_NSLog\n_my_fstat_like")).toEqual([]);
});
it("catches a library that keeps something about a person we didn't say", () => {
  const kept = (type, purpose, linked = true) => ({ NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`, NSPrivacyCollectedDataTypeLinked: linked, NSPrivacyCollectedDataTypePurposes: [`NSPrivacyCollectedDataTypePurpose${purpose}`] });
  const pay = { at: "Pay.bundle", manifest: { NSPrivacyCollectedDataTypes: [kept("ProductInteraction", "Analytics")] } };
  const said = (...types) => judge(app({ own: { ...own, NSPrivacyCollectedDataTypes: types }, libs: [pay] }));
  expect(said()[0]).toContain("Pay.bundle collects ProductInteraction");
  expect(said(kept("ProductInteraction", "AppFunctionality"))[0]).toContain("for Analytics");
  expect(said(kept("ProductInteraction", "Analytics"))).toEqual([]);
  expect(judge(app({ libs: [{ at: "Map.framework", manifest: { NSPrivacyCollectedDataTypes: [kept("CoarseLocation", "Analytics", false)] } }] }))).toEqual([]);
});
