import { describe, expect, it } from "vitest";
import { OURS, aboutPeople, checkWebhook, clean, parseArgs, refOf, unsafe } from "./pilot-smoke.mjs";

const env = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s", STRIPE_SECRET_KEY: "sk_test_x" };
const ALL = ["payment_intent.succeeded", "payment_intent.amount_capturable_updated", "setup_intent.succeeded", "refund.updated", "refund.failed"];

describe("pilot smoke", () => {
  it("won't make a call with a live key, whatever else is set", () => {
    for (const k of ["sk_live_x", "rk_live_x", "whatever"]) expect(unsafe({ ...env, STRIPE_SECRET_KEY: k }, "")).toMatch(/isn't a test key/);
    expect(unsafe(env, "")).toBeNull();
  });
  it("only writes to the project you named", () => {
    expect(unsafe(env, "abcdefghijklmnopqrst")).toBeNull();
    expect(unsafe(env, "somethingelse")).toMatch(/Nothing was run/);
    expect(unsafe({ ...env, SUPABASE_SERVICE_ROLE_KEY: "" }, "abcdefghijklmnopqrst")).toMatch(/needs SUPABASE_SERVICE_ROLE_KEY/);
    expect(unsafe({ ...env, STRIPE_SECRET_KEY: "" }, "abcdefghijklmnopqrst")).toMatch(/needs STRIPE_SECRET_KEY/);
    expect(unsafe({ ...env, SUPABASE_URL: "http://abcdefghijklmnopqrst.supabase.co" }, "")).toMatch(/https/);
    expect(refOf("http://127.0.0.1:54321")).toBe("local");
    expect(() => parseArgs(["--write"])).toThrow(/ref/);
    expect(() => parseArgs(["--write", "--json"])).toThrow(/ref/);
  });
  it("cleans up its own people and nobody else's", () => {
    expect(OURS.test("smoke-0123456789ab-a@rapidual.test")).toBe(true);
    for (const e of ["smoke@rapidual.com", "smoke-0123456789ab-a@rapidual.test.com", "xsmoke-0123456789ab-a@rapidual.test", "smoke-jones-a@rapidual.test"]) expect(OURS.test(e)).toBe(false);
  });
  it("counts a new table with people in it, and not the menu", () => {
    expect(aboutPeople({ stores: ["id", "phone"], chains: ["id"], brand_new: ["id", "user_id"], jobs: ["id", "driver_id"], app_things: ["key"] })).toEqual(["brand_new", "jobs"]);
  });
  it("knows a webhook that points somewhere else, is off, or is missing something", () => {
    const u = "https://x.supabase.co", good = { url: `${u}/functions/v1/stripe-webhook`, status: "enabled", enabled_events: ALL };
    expect(checkWebhook([good], u).status).toBe("ok");
    expect(checkWebhook([{ ...good, enabled_events: ["*"] }], u).status).toBe("ok");
    expect(checkWebhook([{ ...good, url: "https://old" }], u).status).toBe("fail");
    expect(checkWebhook([{ ...good, status: "disabled" }], u).status).toBe("fail");
    expect(checkWebhook([{ ...good, enabled_events: ALL.slice(1) }], u).detail).toContain("payment_intent.succeeded");
    expect(checkWebhook([good, good], u).status).toBe("look");
  });
  it("never repeats a secret", () => {
    expect(clean("key abc123 eyJhbGciOiJI.eyJzdWIiOiIx.abcdefghij pi_1_secret_zz sk_test_9", ["abc123"])).toBe("key [hidden] [token] [secret] [key]");
  });
});
