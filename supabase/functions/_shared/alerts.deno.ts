import {
  ALERT_FETCH_TIMEOUT_MS,
  alertFingerprint,
  alertRequestSignature,
  alertSendFailure,
  alertTimestampFresh,
  alertWithinWindow,
  missingAlertSettings,
  planAlert,
  readAlertDestination,
  redactAlertText,
  unconfiguredAlertResult,
} from "./alerts.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${left} !== ${right}`);
}

const incident = { source: "flush_push_outbox", message: "push failed", fingerprint: "abc" };
const dsn = "https://public@example.test/1";

Deno.test("P42-2 the sentry envelope header carries the dsn and the url does not", () => {
  const sentry = planAlert({
    destination: "sentry",
    sentryDsn: dsn,
    incident,
    nowMs: 1_000,
  });
  assertEquals(sentry.action, "request");
  if (sentry.action !== "request") return;
  const header = JSON.parse(sentry.body.split("\n")[0]) as { dsn?: string };
  assertEquals(header.dsn, dsn);
  assertEquals(sentry.url.includes("public"), false);
  assertEquals(sentry.url, "https://example.test/api/1/envelope/");
});

Deno.test("P42-6 the signature covers the timestamp, the nonce, and the body", async () => {
  const body = "{\"errors\":[]}";
  const first = await alertRequestSignature("alert-secret", "1700000000", "nonce-1", body);
  const moved = await alertRequestSignature("alert-secret", "1700000001", "nonce-1", body);
  const otherNonce = await alertRequestSignature("alert-secret", "1700000000", "nonce-2", body);
  if (first === moved || first === otherNonce) throw new Error("signature ignored an input");
  assertEquals(alertTimestampFresh("1700000000", 1700000000 * 1000), true);
  assertEquals(alertTimestampFresh("1700000000", 1700000000 * 1000 + 6 * 60 * 1000), false);
});

Deno.test("P42-8 none is a visible unconfigured result", () => {
  assertEquals(readAlertDestination({}), "none");
  assertEquals(readAlertDestination({ ALERT_DESTINATION: "" }), "none");
  assertEquals(unconfiguredAlertResult(), {
    ok: true,
    destination: "none",
    configured: false,
    message: "no destination is configured",
    sent: 0,
  });
  assertEquals(planAlert({ destination: "none", incident, nowMs: 1_000 }).action, "skip");
});

Deno.test("P42-9 the email webhook carries its auth token outside the body", () => {
  const email = planAlert({
    destination: "email",
    emailWebhook: "https://example.test/hooks/alerts",
    emailWebhookToken: "hook-token",
    incident,
    nowMs: 1_000,
  });
  assertEquals(email.action, "request");
  if (email.action !== "request") return;
  assertEquals(email.headers.Authorization, "Bearer hook-token");
  assertEquals(email.body.includes("hook-token"), false);
  assertEquals(planAlert({
    destination: "email",
    emailWebhook: "https://example.test/hooks/alerts",
    incident,
    nowMs: 1_000,
  }).action, "misconfigured");
});

Deno.test("P42-10 spaced card numbers are redacted at send time", () => {
  assertEquals(redactAlertText("card 4242 4242 4242 4242 declined"), "card [card] declined");
});

Deno.test("P42-10 dashed card numbers are redacted at send time", () => {
  assertEquals(redactAlertText("card 4242-4242-4242-4242 declined"), "card [card] declined");
});

Deno.test("P42-10 email addresses are redacted at send time", () => {
  assertEquals(redactAlertText("user ada@rapidual.test failed"), "user [email] failed");
});

Deno.test("P42-10 phone numbers are redacted at send time", () => {
  assertEquals(redactAlertText("call +1 415 555 1212"), "call [phone]");
});

Deno.test("P42-27 NANP numbers are redacted and a 10-digit epoch second is not", () => {
  assertEquals(redactAlertText("call 7145551234 or +17145551234"), "call [phone] or [phone]");
  assertEquals(redactAlertText("epoch 1700000000 and 1700000000000"), "epoch 1700000000 and 1700000000000");
});

Deno.test("P42-31 card numbers with uneven groups, double spaces, or dots are redacted", () => {
  assertEquals(redactAlertText("card 3782 822463 10005 declined"), "card [card] declined");
  assertEquals(redactAlertText("card 3782  822463  10005 declined"), "card [card] declined");
  assertEquals(redactAlertText("card 3782.822463.10005 declined"), "card [card] declined");
  assertEquals(redactAlertText("card 1111 1111 1111 1111 declined"), "card 1111 1111 1111 1111 declined");
  assertEquals(redactAlertText("epoch 1700000000000"), "epoch 1700000000000");
});

Deno.test("P42-32 a spaced international number keeps the date that follows it", () => {
  assertEquals(redactAlertText("call +44 7911 123456 - 2026-12-10"), "call [phone] - 2026-12-10");
  assertEquals(redactAlertText("call +44 20 7946 0958 - 2026-12-10"), "call [phone] - 2026-12-10");
  assertEquals(redactAlertText("call +44 7911 123456"), "call [phone]");
});

Deno.test("P42-28 spaced international numbers with a long group are redacted", () => {
  assertEquals(redactAlertText("call +44 20 7946 0958"), "call [phone]");
  assertEquals(redactAlertText("call +44 7911 123456"), "call [phone]");
  assertEquals(redactAlertText("task_test_runner and sk_live_abc"), "task_test_runner and [key]");
});

Deno.test("P42-18 setup-intent secrets and live keys are redacted at send time", () => {
  assertEquals(
    redactAlertText("token seti_1Habc_secret_QQQ1234 key sk_live_51Habc rk_live_51Habc pk_live_51Habc whsec_abc"),
    "token [secret] key [key] [key] [key] [key]",
  );
});

Deno.test("P42-10 bearer tokens are redacted at send time", () => {
  assertEquals(redactAlertText("Authorization Bearer abc.def.ghi"), "Authorization Bearer [token]");
});

Deno.test("P42-10 jwt tokens are redacted at send time", () => {
  assertEquals(
    redactAlertText("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature"),
    "token [jwt]",
  );
});

Deno.test("P42-11 a timeout is a failed send", () => {
  assertEquals(ALERT_FETCH_TIMEOUT_MS, 5000);
  assertEquals(alertSendFailure(Object.assign(new Error("The signal has been aborted"), { name: "TimeoutError" })), "timeout");
  assertEquals(alertSendFailure(new Error("destination returned 500")), "send_failed");
});

Deno.test("B-261 a card beside other digits is redacted and a word is not", () => {
  assertEquals(redactAlertText("card 4242424242424242 2026-12-10"), "card [card] 2026-12-10");
  assertEquals(redactAlertText("card 4242 4242 4242 4242 2026-12-10"), "card [card] 2026-12-10");
  assertEquals(redactAlertText("card 4242 4242 4242 4242 123"), "card [card] 123");
  assertEquals(redactAlertText("order 12 4242424242424242"), "order 12 [card]");
  assertEquals(redactAlertText("amount 500 4242424242424242"), "amount 500 [card]");
  assertEquals(redactAlertText("4242424242424242 4242424242424242"), "[card] [card]");
  assertEquals(redactAlertText("5 3782 822463 10005"), "5 [card]");
  assertEquals(redactAlertText("card 4242 4242 4242 4242 12/27").includes("4242"), false);
  assertEquals(redactAlertText("ch_4242424242424242"), "ch_4242424242424242");
  assertEquals(redactAlertText("trace 4242424242424242abc"), "trace 4242424242424242abc");
});

Deno.test("B-264 NBSP, narrow NBSP, and BOM are separators in both cards and phones", () => {
  for (const sep of ["\u00a0", "\u202f", "\ufeff"]) {
    assertEquals(redactAlertText(`card 4242${sep}4242${sep}4242${sep}4242 declined`), "card [card] declined");
    assertEquals(redactAlertText(`call +44${sep}7911${sep}123456`), "call [phone]");
  }
});

Deno.test("the redaction corpus matches the committed SQL expectations", () => {
  const rows = JSON.parse(Deno.readTextFileSync(new URL("../../tests/redaction-corpus.json", import.meta.url))) as Array<{
    input: string;
    expected: string;
  }>;
  if (rows.length < 500) throw new Error(`corpus has ${rows.length} rows`);
  for (const row of rows) assertEquals(redactAlertText(row.input), row.expected);
});

Deno.test("the same fingerprint is skipped inside the window", async () => {
  const fingerprint = await alertFingerprint("flush_push_outbox", "push failed");
  assertEquals(fingerprint.length, 64);
  assertEquals(alertWithinWindow(1_000, 1_000 + 59 * 60 * 1000), true);
  assertEquals(alertWithinWindow(1_000, 1_000 + 61 * 60 * 1000), false);
});

Deno.test("alerts turn on by themselves when both email secrets are there", () => {
  const email = { ALERT_EMAIL_WEBHOOK_URL: "https://mail.example.test/hook", ALERT_EMAIL_WEBHOOK_TOKEN: "made-up" };
  assertEquals([readAlertDestination(email), missingAlertSettings(email)], ["email", []]);
  assertEquals(readAlertDestination({ ...email, ALERT_DESTINATION: "none" }), "none");
  assertEquals(missingAlertSettings({ ...email, ALERT_DESTINATION: "none" }), []);
});

Deno.test("a destination without its own secrets is off, and says which", () => {
  assertEquals([readAlertDestination({}), missingAlertSettings({})], ["none", ["ALERT_EMAIL_WEBHOOK_URL", "ALERT_EMAIL_WEBHOOK_TOKEN"]]);
  assertEquals(missingAlertSettings({ ALERT_DESTINATION: "email", ALERT_EMAIL_WEBHOOK_URL: "https://mail.example.test/hook", ALERT_EMAIL_WEBHOOK_TOKEN: " " }), ["ALERT_EMAIL_WEBHOOK_TOKEN"]);
  assertEquals(missingAlertSettings({ ALERT_DESTINATION: "sentry" }), ["SENTRY_DSN"]);
  // Crash reporting uses this one, so it doesn't pick where alerts go.
  assertEquals(readAlertDestination({ SENTRY_DSN: dsn }), "none");
});
