import fs from "node:fs";
import path from "node:path";

/** The fake one is only ever this machine. Any other value is ignored. */
const LOCAL_STRIPE = /^http:\/\/127\.0\.0\.1:\d+$/;
const STRIPE = LOCAL_STRIPE.test(process.env.STRIPE_API_BASE ?? "") ? process.env.STRIPE_API_BASE : "https://api.stripe.com";
/** "Local" runs on this machine with a fake Stripe. "Hosted" is the real project in Stripe test mode. */
export const WHERE = process.env.E2E_WHERE === "local" ? "Local" : "Hosted";

const REQUIRED = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "STRIPE_SECRET_KEY",
  "WASHHQ_FN_SECRET",
];

/** Exit before any network call when config is missing or the Stripe key is not test-mode. */
export function loadEnv() {
  const missing = REQUIRED.filter((name) => !process.env[name] || !String(process.env[name]).trim());
  if (missing.length) {
    console.error(`Refusing to run. Set ${missing.join(", ")}.`);
    process.exit(1);
  }
  const stripe = process.env.STRIPE_SECRET_KEY.trim();
  if (!stripe.startsWith("sk_test_")) {
    console.error("STRIPE_SECRET_KEY must start with sk_test_. Refusing to run.");
    process.exit(1);
  }
  const url = process.env.SUPABASE_URL.trim().replace(/\/+$/, "");
  return {
    url,
    anon: process.env.SUPABASE_ANON_KEY.trim(),
    service: process.env.SUPABASE_SERVICE_ROLE_KEY.trim(),
    stripe,
    washhq: process.env.WASHHQ_FN_SECRET.trim(),
  };
}

export function createRunner(env) {
  const checks = [];
  const secrets = [env.anon, env.service, env.stripe, env.washhq].filter((value) => value && value.length >= 6);
  const redact = (value) => {
    let text = String(value ?? "");
    for (const secret of secrets) text = text.split(secret).join("[redacted]");
    return text
      .replace(/sk_(?:test|live)_[A-Za-z0-9]+/g, "sk_[redacted]")
      .replace(/rk_(?:test|live)_[A-Za-z0-9]+/g, "rk_[redacted]")
      .replace(/whsec_[A-Za-z0-9]+/g, "whsec_[redacted]")
      .replace(/\bek_[A-Za-z0-9]+\b/g, "ek_[redacted]")
      .replace(/\b(?:seti|pi|cs)_[A-Za-z0-9]+_secret_[A-Za-z0-9]+\b/g, "[client_secret]")
      .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]");
  };
  return {
    env,
    redact,
    checks,
    users: [],
    refundIds: [],
    cancelIds: [],
    customerIds: new Set(),
    session: null,
    assert(name, pass, detail) {
      const ok = Boolean(pass);
      const safe = detail == null || detail === "" ? "" : redact(detail).slice(0, 400);
      checks.push({ name, ok, detail: safe });
      console.log(`${ok ? "PASS" : "FAIL"} ${name}${safe ? " — " + safe : ""}`);
      return ok;
    },
  };
}

export async function request(url, { method = "GET", headers = {}, body, form } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(30_000) };
  if (form) {
    init.headers["Content-Type"] = "application/x-www-form-urlencoded";
    init.body = new URLSearchParams(form);
  } else if (body !== undefined) {
    init.headers["Content-Type"] = init.headers["Content-Type"] ?? "application/json";
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, text };
}

export function svcHeaders(env) {
  return {
    apikey: env.service,
    Authorization: `Bearer ${env.service}`,
    "Content-Type": "application/json",
  };
}

export function userHeaders(env, jwt) {
  return {
    apikey: env.anon,
    Authorization: `Bearer ${jwt}`,
    "Content-Type": "application/json",
  };
}

export function anonHeaders(env) {
  return { apikey: env.anon, "Content-Type": "application/json" };
}

/** Short debug text. Strips Stripe client secrets before the runner redacts the rest. */
export function describeResponse(res) {
  if (res.body && typeof res.body === "object") {
    const clone = { ...res.body };
    delete clone.client_secret;
    delete clone.clientSecret;
    delete clone.setupIntent;
    delete clone.ephemeralKey;
    delete clone.ephemeral_key;
    return `${res.status} ${JSON.stringify(clone)}`;
  }
  return `${res.status} ${String(res.text ?? "")}`;
}

/** A real street in a pilot ZIP, saved the way the app saves one. */
export async function saveAddress(ctx, headers, userId) {
  const saved = await request(`${ctx.env.url}/rest/v1/addresses`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=representation" },
    body: {
      user_id: userId, label: "Home", line1: "100 Civic Center Dr", city: "Newport Beach", state: "CA", zip: "92660",
      lat: 33.6109, lng: -117.8737, geocoded_lat: 33.6109, geocoded_lng: -117.8737, verified_source: "mapbox_search", mapbox_id: "e2e",
    },
  });
  const row = Array.isArray(saved.body) ? saved.body[0] : null;
  ctx.assert("save address", saved.status === 201 && Boolean(row?.id), describeResponse(saved));
  return row?.id ?? null;
}

/** The first day the server will really take a pickup. */
export async function openSlot(ctx, headers, addressId) {
  const days = await request(`${ctx.env.url}/rest/v1/rpc/available_pickup_days`, { method: "POST", headers, body: { p_address: addressId, p_count: 6 } });
  const slot = Array.isArray(days.body) ? days.body[0] : null;
  ctx.assert("a pickup day is open", days.status === 200 && Boolean(slot?.starts_at), describeResponse(days));
  return slot;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function fnUrl(env, name) {
  return `${env.url}/functions/v1/${name}`;
}

export async function stripeApi(ctx, path, { method = "GET", form } = {}) {
  return request(`${STRIPE}/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${ctx.env.stripe}` },
    form,
  });
}

export function summarize(ctx) {
  // A run that checked nothing proves nothing.
  if (ctx.checks.length < 10) ctx.assert("the run checked something", false, `only ${ctx.checks.length} checks ran`);
  const passed = ctx.checks.filter((check) => check.ok).length;
  const failed = ctx.checks.length - passed;
  const line = `e2e summary: ${passed} passed, ${failed} failed`;
  console.log(line);
  const dir = path.resolve("e2e-results");
  fs.mkdirSync(dir, { recursive: true });
  const markdown = [
    `### ${WHERE} e2e`,
    "",
    line,
    "",
    ...ctx.checks.map((check) => `- ${check.ok ? "PASS" : "FAIL"} ${check.name}${check.detail ? ` — ${check.detail}` : ""}`),
    "",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "summary.md"), markdown);
  fs.writeFileSync(
    path.join(dir, "results.json"),
    JSON.stringify({ passed, failed, checks: ctx.checks }, null, 2),
  );
  return failed > 0;
}
