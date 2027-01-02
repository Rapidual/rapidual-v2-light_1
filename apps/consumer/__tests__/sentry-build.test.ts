const patch = (require("../../../plugins/withSentrySkipUpload.js") as { patchShellScript: (s: string) => string }).patchShellScript;

const STEP = JSON.stringify("/bin/sh ../../node_modules/@sentry/react-native/scripts/sentry-xcode.sh");

describe("a build with no Sentry token", () => {
  it("skips the upload instead of failing", () => {
    const script = JSON.parse(patch(STEP)) as string;
    expect(script).toMatch(/^if \[ -z "\$SENTRY_AUTH_TOKEN" \]; then\n {2}export SENTRY_DISABLE_AUTO_UPLOAD=true\nfi\n/);
    expect(script).toContain("sentry-xcode.sh");
  });
  it("is written once, and leaves every other step alone", () => {
    expect(patch(patch(STEP))).toBe(patch(STEP));
    expect(patch(JSON.stringify("echo hello"))).toBe(JSON.stringify("echo hello"));
  });
});

describe("one name to set", () => {
  const read = (env: Record<string, string | undefined>) => {
    const before = { EXPO_PUBLIC_SENTRY_DSN: process.env.EXPO_PUBLIC_SENTRY_DSN, SENTRY_DSN: process.env.SENTRY_DSN };
    delete process.env.EXPO_PUBLIC_SENTRY_DSN; delete process.env.SENTRY_DSN;
    Object.assign(process.env, env);
    let kinds: string[] = [];
    jest.isolateModules(() => {
      const make = (require("../app.config") as { default: (c: { config: object }) => { ios: { privacyManifests: { NSPrivacyCollectedDataTypes: { NSPrivacyCollectedDataType: string }[] } } } }).default;
      kinds = make({ config: {} }).ios.privacyManifests.NSPrivacyCollectedDataTypes.map((t) => t.NSPrivacyCollectedDataType);
    });
    const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    return { dsn, crash: kinds.some((k) => k.endsWith("CrashData")) };
  };
  it("SENTRY_DSN turns the app's reports on, and the privacy manifest says so", () => {
    expect(read({ SENTRY_DSN: "https://k@example.test/1" })).toEqual({ dsn: "https://k@example.test/1", crash: true });
    expect(read({ EXPO_PUBLIC_SENTRY_DSN: "https://k@example.test/2", SENTRY_DSN: "https://k@example.test/1" }).dsn).toBe("https://k@example.test/2");
  });
  it("without one, neither", () => { expect(read({})).toEqual({ dsn: undefined, crash: false }); });
});
