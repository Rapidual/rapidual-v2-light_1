import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";

const app = config({ config: {} } as never);
const privacyManifest = app.ios?.privacyManifests ?? {};

const modules = join(__dirname, "../../../node_modules");
const find = (dir: string, depth = 0): string[] =>
  depth > 6 ? [] : readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (/^(example|node_modules|android|__tests__)$/.test(e.name) ? [] : find(join(dir, e.name), depth + 1)) : e.name === "PrivacyInfo.xcprivacy" ? [join(dir, e.name)] : []);
/** Every library the app installs that can hold iOS code. */
const libraries = readdirSync(modules).flatMap((name) => (name.startsWith("@") ? readdirSync(join(modules, name)).map((n) => `${name}/${n}`) : [name]))
  .filter((name) => /^(expo|react-native)|^@(expo|react-native|stripe|rnmapbox|sentry|shopify|gorhom)/.test(name) && existsSync(join(modules, name, "package.json")));
const declared = new Map((privacyManifest.NSPrivacyAccessedAPITypes ?? []).map((t) => [t.NSPrivacyAccessedAPIType, t.NSPrivacyAccessedAPITypeReasons]));

it("gives every reason its libraries give", () => {
  const files = libraries.flatMap((name) => find(join(modules, name)));
  expect(files.length).toBeGreaterThan(5);
  const missing = files.flatMap((file) => {
    const xml = readFileSync(file, "utf8");
    return [...xml.matchAll(/<key>NSPrivacyAccessedAPIType<\/key>\s*<string>(\w+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>|<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>\s*<key>NSPrivacyAccessedAPIType<\/key>\s*<string>(\w+)<\/string>/g)]
      .flatMap((m) => [...(m[2] ?? m[3] ?? "").matchAll(/<string>([\w.]+)<\/string>/g)].map((r) => ({ type: m[1] ?? m[4] ?? "", reason: r[1] ?? "" })))
      .filter(({ type, reason }) => !declared.get(type)?.includes(reason))
      .map(({ type, reason }) => `${type} ${reason}`);
  });
  expect([...new Set(missing)]).toEqual([]);
});

it("lists crash data only in a build that reports crashes, and ties it to nobody", () => {
  const crash = () => (config({ config: {} } as never).ios?.privacyManifests?.NSPrivacyCollectedDataTypes ?? []).find((t) => t.NSPrivacyCollectedDataType.endsWith("CrashData"));
  const before = process.env.EXPO_PUBLIC_SENTRY_DSN;
  delete process.env.EXPO_PUBLIC_SENTRY_DSN;
  expect(crash()).toBeUndefined();
  process.env.EXPO_PUBLIC_SENTRY_DSN = "https://key@example.ingest.sentry.io/1";
  expect(crash()).toMatchObject({ NSPrivacyCollectedDataTypeLinked: false, NSPrivacyCollectedDataTypeTracking: false });
  if (before === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN; else process.env.EXPO_PUBLIC_SENTRY_DSN = before;
});

it("tracks nobody", () => {
  expect(privacyManifest.NSPrivacyTracking).toBe(false);
  expect(privacyManifest.NSPrivacyTrackingDomains).toEqual([]);
  expect((privacyManifest.NSPrivacyCollectedDataTypes ?? []).some((t) => t.NSPrivacyCollectedDataTypeTracking)).toBe(false);
});

it("asks for nothing it doesn't use, and says why in Rapidual's own words", () => {
  const options = Object.fromEntries((app.plugins ?? []).flatMap((p) => (Array.isArray(p) ? [[p[0], p[1] as Record<string, unknown>]] : [])));
  expect(options["expo-secure-store"]?.faceIDPermission).toBe(false);
  expect(options["expo-camera"]?.microphonePermission).toBe(false);
  expect(options["expo-image-picker"]?.microphonePermission).toBe(false);
  // The app asks for write-only access. Without this key, iOS refuses it.
  expect(options["expo-calendar"]).toMatchObject({ writeOnlyAccess: true, remindersPermission: false });
  expect(JSON.stringify(app)).not.toMatch(/Allow \$\(PRODUCT_NAME\)/);
  expect(app.ios?.supportsTablet).toBe(false);
});

it("matches the App Privacy answers in the submission guide", () => {
  const guide = readFileSync(join(__dirname, "../../../docs/app-store-submission.md"), "utf8");
  const table = guide.slice(guide.indexOf("## 4. App Privacy"), guide.indexOf("If the build has crash reporting on"));
  const words = [...table.matchAll(/^\| ([A-Z][A-Za-z ]+) \| /gm)].map((m) => m[1]!.replace(/ /g, "").toLowerCase()).filter((w) => w !== "apple'sname");
  const types = (privacyManifest.NSPrivacyCollectedDataTypes ?? []).map((t) => t.NSPrivacyCollectedDataType.replace("NSPrivacyCollectedDataType", "").toLowerCase()).filter((t) => t !== "crashdata");
  expect(words.sort()).toEqual(types.sort());
});
