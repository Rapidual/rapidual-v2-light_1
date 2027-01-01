import { readFileSync } from "fs";
import { join } from "path";
import { PRIVACY_URL, SUPPORT_HOURS, SUPPORT_PHONE, SUPPORT_URL } from "@rapidual/shared";
import appConfig, { checkBuild } from "../app.config";
import listing from "../store.config";

const app = appConfig({ config: {} } as Parameters<typeof appConfig>[0]);
const eas = JSON.parse(readFileSync(join(__dirname, "../eas.json"), "utf8"));
const info = listing.apple.info["en-US"];
const all = JSON.stringify(listing);

it("fits Apple's limits", () => {
  expect(info.title.length).toBeLessThanOrEqual(30);
  expect(info.subtitle.length).toBeLessThanOrEqual(30);
  expect(info.promoText.length).toBeLessThanOrEqual(170);
  expect(info.description.length).toBeLessThanOrEqual(4000);
  expect(info.keywords.join(",").length).toBeLessThanOrEqual(100);
  expect(listing.apple.review.notes.length).toBeLessThanOrEqual(4000);
});

it("says only what's true", () => {
  expect(info.description).toMatch(/Monday to Friday, 8 AM to 6 PM/);
  expect(info.description).toMatch(/Friday pickups come back Monday/);
  expect(info.description).toMatch(/\$7 for one bag, down to \$5 a bag for five or more/);
  expect(info.description).toContain(`Call us ${SUPPORT_HOURS}`);
  // Off, so not promised.
  expect(all).not.toMatch(/24\s?\/\s?7|on.demand|Saturday|same.day|CO2|referral/i);
  expect([info.supportUrl, info.privacyPolicyUrl]).toEqual([SUPPORT_URL, PRIVACY_URL]);
  expect(listing.apple.review.phone).toBe(SUPPORT_PHONE);
  expect(listing.apple.copyright).toBe("2027 Rapidual, Inc.");
});

it("promises a service only when you say it's on, and still fits", () => {
  const read = (env: Record<string, string>) => {
    const before = { ...process.env };
    Object.assign(process.env, env);
    let out!: typeof listing;
    jest.isolateModules(() => { out = jest.requireActual<typeof listing>("../store.config"); });
    process.env = before;
    return { subtitle: out.apple.info["en-US"].subtitle, description: out.apple.info["en-US"].description, notes: out.apple.review.notes };
  };
  const on = read({ APP_LISTING_STORES: "on", APP_LISTING_PICKUP_NOW: "on" });
  expect(on.description).toMatch(/SAME-DAY STORES/);
  expect(on.description).toContain("$5.99, or $3.99 when it rides with your laundry");
  expect(on.subtitle).toBe("Laundry and errands, one trip");
  expect(on.subtitle.length).toBeLessThanOrEqual(30);
  expect(on.description).toMatch(/8 AM to 8 PM, every day but Christmas and New Year's Day/);
  expect(on.notes).toMatch(/Open Shop, choose a store/);
  expect(on.notes.length).toBeLessThanOrEqual(4000);
  expect(on.description).not.toMatch(/24\s?\/\s?7|Saturday|CO2/i);
  const off = read({});
  expect(off.subtitle + off.description + off.notes).not.toMatch(/stores|errands|Pick up now/i);
});

it("tells the reviewer what they'd otherwise get stuck on", () => {
  const { notes } = listing.apple.review;
  for (const part of [/3\.1\.3\(e\)/, /5\.1\.1\(v\)/, /type any other ZIP/, /background location/i, /Stripe, not In-App Purchase/]) expect(notes).toMatch(part);
  // The words on the buttons it sends them to.
  const welcome = readFileSync(join(__dirname, "../app/(auth)/welcome.tsx"), "utf8");
  expect(welcome).toContain("See prices and where we pick up");
});

it("holds no sign-in", () => {
  expect(listing.apple.review.demoUsername).toBe("");
  expect(listing.apple.review.demoPassword).toBe("");
  expect(all).not.toMatch(/@/);
});

it("matches the version, and the build number goes up by itself", () => {
  expect(listing.apple.version).toBe(app.version);
  expect(JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")).version).toBe(app.version);
  expect(eas.cli.appVersionSource).toBe("remote");
  expect(eas.build.production.autoIncrement).toBe(true);
  expect(eas.build.testflight.extends).toBe("production");
});

const good = {
  EAS_BUILD: "true", EAS_BUILD_PROFILE: "testflight", EXPO_PUBLIC_SUPABASE_URL: "https://x.test", EXPO_PUBLIC_SUPABASE_ANON_KEY: "x",
  EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_x", EXPO_PUBLIC_MAPBOX_TOKEN: "x", MAPBOX_DOWNLOAD_TOKEN: "x",
};
it("stops a build that couldn't work, by name and never by value", () => {
  expect(() => checkBuild(good)).not.toThrow();
  expect(() => checkBuild({ ...good, EXPO_PUBLIC_SUPABASE_URL: "" })).toThrow(/needs EXPO_PUBLIC_SUPABASE_URL\./);
  expect(() => checkBuild({ ...good, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_abc" })).toThrow(/must be a pk_test_ key/);
  expect(() => checkBuild({ ...good, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_abc" })).not.toThrow(/pk_live_abc/);
  expect(() => checkBuild({ ...good, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_abc" })).not.toThrow();
  // A laptop, CI, and a developer's build are left alone.
  expect(() => checkBuild({})).not.toThrow();
  expect(() => checkBuild({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "development" })).not.toThrow();
});
