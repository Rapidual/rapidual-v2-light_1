import { describe, expect, it } from "vitest";
import { checkApplePay, checkBranches, checkFlags, checkFunctions, checkJobs, checkMapbox, checkMigrations, checkPeople, checkStripe, connection, expected, parseArgs, summary } from "./pilot-preflight.mjs";

const said = (checks) => checks.map((c) => c.status).join(" ");
const answer = (status, body = {}) => ({ status, body: null, json: async () => body });

describe("pilot preflight", () => {
  it("is ready only when nothing failed and nothing was left unchecked", () => {
    expect(summary([{ status: "ok" }, { status: "look" }]).ready).toBe(true);
    expect(summary([{ status: "ok" }, { status: "skip" }]).ready).toBe(false);
    expect(summary([{ status: "ok" }, { status: "fail" }]).ready).toBe(false);
  });
  it("names the migrations hosted doesn't have, and any it shouldn't", () => {
    expect(said(checkMigrations(["0070", "0071"], ["0070", "0071", "20240101"]))).toBe("ok");
    const [missing] = checkMigrations(["0070", "0071", "0072"], ["0070"]);
    expect(missing).toMatchObject({ status: "fail", detail: "2 not applied: 0071, 0072. Hosted is at 0070." });
    expect(said(checkMigrations(["0070"], ["0070", "0099"]))).toBe("ok look");
  });
  it("reads what a commit should have", () => {
    const now = expected(new URL("..", import.meta.url).pathname, "");
    expect(now.migrations).toContain("0121");
    expect(now.functions).toContain("same-day-checkout");
    expect(now.functions).not.toContain("_shared");
  });
  it("checks each half of Apple Pay, and never fails a build that's just cards", () => {
    const config = 'bundleIdentifier: "com.x.app", ...(process.env.EXPO_PUBLIC_APPLE_PAY === "1" ? { merchantIdentifier: "merchant.com.x" } : {})', profiles = ["production", "testflight"];
    expect(said(checkApplePay({ config, profiles, flag: false }))).toBe("ok ok");
    expect(checkApplePay({ config, profiles })[1].detail).toBe("Off in the build. People pay by card.");
    // On in one place only: cards still work, so it's something to look at.
    expect(said(checkApplePay({ config, profiles, flag: true }))).toBe("ok look look look");
    expect(said(checkApplePay({ build: "1", config, profiles, flag: false }))).toBe("ok look look look");
    expect(said(checkApplePay({ build: "1", config, profiles, flag: true }))).toBe("ok ok look look");
    expect(said(checkApplePay({ build: "1", config, profiles }))).toBe("ok skip look look");
    expect(said(checkApplePay({ build: "true", config, profiles, flag: false }))).toBe("ok fail");
    // The entitlement in every build, or missing.
    expect(said(checkApplePay({ config: '{ merchantIdentifier: "merchant.com.x" }', profiles, flag: false }))).toBe("fail ok");
    expect(said(checkApplePay({ config: "", profiles, flag: false }))).toBe("fail ok");
    expect(said(checkApplePay({ build: "1", config, profiles: [], flag: true }))).toBe("ok ok fail look");
  });
  it("stops at a live key anywhere, and at a pair that doesn't match", () => {
    expect(said(checkStripe({ publishable: "pk_test_a", secret: "sk_test_a", live: 0 }))).toBe("ok ok ok ok");
    expect(said(checkStripe({ publishable: "pk_live_a", secret: "sk_test_a", live: 0 }))).toBe("fail ok fail ok");
    expect(said(checkStripe({ publishable: "pk_test_a", secret: "rk_live_a", live: 2 }))).toBe("ok fail fail fail");
    expect(said(checkStripe({}))).toBe("skip skip");
    expect(JSON.stringify(checkStripe({ publishable: "pk_live_hunter2", secret: "sk_live_hunter2", live: 0 }))).not.toContain("hunter2");
  });
  it("points at each switch that's on, and a closed pickup day", () => {
    const day = "2026-12-31";
    expect(said(checkFlags({ same_day: { enabled: false }, driver_payouts: { mode: "off" }, closed_dates: [] }, { day }))).toBe("ok ok");
    expect(checkFlags({ same_day: { enabled: true }, driver_payouts: { mode: "live" }, closed_dates: ["2026-12-31"] }, { day }).map((c) => c.detail)).toEqual(["same_day, driver_payouts. They ship off. Leave them on only if you meant to.", "2026-12-31 is on the closed list."]);
    expect(said(checkFlags({ same_day: { enabled: false, testers: ["a"] } }, { day, sameDay: true }))).toBe("ok look ok ok");
    expect(said(checkFlags({ same_day: { enabled: false, testers: [] } }, { day, sameDay: true }))).toBe("ok ok fail");
  });
  it("needs people, jobs that run, and stores with hours", () => {
    expect(said(checkPeople({ admins: 1, drivers: 0, washhq: 1, phones: 0 }))).toBe("ok fail ok look");
    const job = { name: "a", active: true, minutes: true, ran: 60, failed: 0 };
    expect([[job], [{ ...job, active: false }], [{ ...job, failed: 60 }], [{ ...job, ran: 0 }], []].map((j) => said(checkJobs(j)))).toEqual(["ok ok", "fail ok", "ok fail", "ok fail", "fail"]);
    expect(checkJobs([{ ...job, name: "check-backend-errors", failed: 60 }]).map((c) => c.name)).toEqual(["Errors", "Scheduled", "Last hour"]);
    const chain = { name: "T", live: true, logo: true, all: 3, branches: 2, hours: 2, items: 5 };
    expect([chain, { ...chain, logo: false }, { ...chain, hours: 1 }, { ...chain, branches: 0, hours: 0 }, { ...chain, live: false }].map((c) => said(checkBranches([c])))).toEqual(["ok", "look", "fail", "fail", "look"]);
  });
  it("only asks functions whether they're awake, and knows missing from broken", async () => {
    const asked = [];
    const got = await checkFunctions("https://x.test", ["a", "b", "c", "d"], async (url, init) => { asked.push(init.method); if (url.endsWith("/d")) throw new Error("no"); return answer(url.endsWith("/b") ? 404 : url.endsWith("/c") ? 401 : 200); });
    expect(new Set(asked)).toEqual(new Set(["OPTIONS"]));
    expect(got.map((c) => c.detail)).toEqual(["1 missing: b.", "d (no answer)"]);
  });
  it("asks Mapbox about a token without repeating it, and won't take a secret one for the app", async () => {
    expect((await checkMapbox("t", "E", "pk.abc", "pk", async () => answer(200, { code: "TokenValid" }))).status).toBe("ok");
    expect(await checkMapbox("t", "E", "pk.abc", "pk", async () => answer(401, { code: "TokenRevoked" }))).toMatchObject({ status: "fail", detail: "Mapbox says TokenRevoked." });
    expect((await checkMapbox("t", "E", "sk.abc", "pk")).status).toBe("fail");
    expect((await checkMapbox("t", "E", "", "pk")).status).toBe("skip");
  });
  it("splits the address up, so a password never shows in the list of running programs", () => {
    expect(connection("postgresql://me.ref:p%40ss@db.example.test:6543/postgres?sslmode=require")).toEqual({ PGHOST: "db.example.test", PGPORT: "6543", PGUSER: "me.ref", PGPASSWORD: "p@ss", PGDATABASE: "postgres", PGSSLMODE: "require" });
  });
  it("says no to what it doesn't know", () => {
    expect(() => parseArgs(["--fix"])).toThrow("unknown");
    expect(() => parseArgs(["--day", "Thursday"])).toThrow("2026-12-31");
    expect(() => parseArgs(["--ref", "a; rm x"])).toThrow("commit");
  });
});
