/**
 * Read-only Stripe preflight. It looks at key prefixes, webhook event names,
 * and whether required settings are present. It never returns a secret value
 * and it never calls Stripe.
 *
 * TestFlight stays in test mode. A live cutover is a separate mode, and it
 * fails if the TestFlight publishable key is live.
 */

export const REQUIRED_WEBHOOK_EVENTS = [
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "payment_intent.amount_capturable_updated",
  "setup_intent.succeeded",
  "charge.refunded",
  "refund.updated",
  "refund.failed",
  "charge.refund.updated",
] as const;

export const TESTFLIGHT_ENV = [
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY",
] as const;

export const LIVE_CUTOVER_ENV = [
  ...TESTFLIGHT_ENV,
  "STRIPE_ACCOUNT_ID",
] as const;

export type PreflightMode = "testflight" | "live-cutover";

export interface PreflightCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface PreflightReport {
  ok: boolean;
  mode: PreflightMode;
  checks: PreflightCheck[];
}

export interface PreflightInput {
  mode: PreflightMode;
  env: Record<string, string | undefined>;
  webhookEvents: string[];
  /** TestFlight publishable key, checked even during a live cutover. */
  testflightPublishableKey?: string;
}

function present(value: string | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

function prefixOf(value: string | undefined, allowed: string[]): string {
  if (!present(value)) return "missing";
  const hit = allowed.find((prefix) => value!.startsWith(prefix));
  return hit ?? "unexpected";
}

export function runStripePreflight(input: PreflightInput): PreflightReport {
  const checks: PreflightCheck[] = [];
  const required = input.mode === "live-cutover" ? LIVE_CUTOVER_ENV : TESTFLIGHT_ENV;
  for (const name of required) {
    const ok = present(input.env[name]);
    checks.push({ name: `env:${name}`, ok, detail: ok ? "present" : "missing" });
  }

  const secret = prefixOf(input.env.STRIPE_SECRET_KEY, ["sk_test_", "sk_live_"]);
  const publishable = prefixOf(input.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, ["pk_test_", "pk_live_"]);
  const webhook = prefixOf(input.env.STRIPE_WEBHOOK_SECRET, ["whsec_"]);
  checks.push({ name: "secret-prefix", ok: secret === "sk_test_" || secret === "sk_live_", detail: secret });
  checks.push({ name: "publishable-prefix", ok: publishable === "pk_test_" || publishable === "pk_live_", detail: publishable });
  checks.push({ name: "webhook-secret-prefix", ok: webhook === "whsec_", detail: webhook });

  const sameMode = (secret === "sk_test_" && publishable === "pk_test_") || (secret === "sk_live_" && publishable === "pk_live_");
  checks.push({
    name: "test-live-isolation",
    ok: sameMode,
    detail: sameMode ? "secret and publishable keys are the same mode" : "secret and publishable keys are mixed or missing",
  });

  if (input.mode === "testflight") {
    const testOnly = secret === "sk_test_" && publishable === "pk_test_";
    checks.push({
      name: "testflight-stays-test",
      ok: testOnly,
      detail: testOnly ? "TestFlight is on Stripe test keys" : "TestFlight must stay on sk_test_ and pk_test_",
    });
  } else {
    const live = secret === "sk_live_" && publishable === "pk_live_";
    checks.push({
      name: "live-cutover-keys",
      ok: live,
      detail: live ? "live cutover keys are live" : "live cutover needs sk_live_ and pk_live_",
    });
    const flight = prefixOf(input.testflightPublishableKey, ["pk_test_", "pk_live_"]);
    checks.push({
      name: "testflight-still-test",
      ok: flight === "pk_test_",
      detail: flight === "pk_test_" ? "TestFlight publishable key stays pk_test_" : "TestFlight publishable key must stay pk_test_",
    });
  }

  const subscribed = new Set(input.webhookEvents);
  const missing = REQUIRED_WEBHOOK_EVENTS.filter((event) => !subscribed.has(event));
  checks.push({
    name: "webhook-events",
    ok: missing.length === 0,
    detail: missing.length === 0 ? "required events are covered" : `missing ${missing.join(", ")}`,
  });

  return { ok: checks.every((check) => check.ok), mode: input.mode, checks };
}
