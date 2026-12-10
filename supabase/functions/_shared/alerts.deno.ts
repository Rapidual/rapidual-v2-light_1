import { alertFingerprint, alertWithinWindow, planAlert, readAlertDestination } from "./alerts.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${left} !== ${right}`);
}

const incident = { source: "flush_push_outbox", message: "push failed", fingerprint: "abc" };

Deno.test("unset and none send nothing", () => {
  assertEquals(readAlertDestination({}), "none");
  assertEquals(readAlertDestination({ ALERT_DESTINATION: "" }), "none");
  assertEquals(readAlertDestination({ ALERT_DESTINATION: "none" }), "none");
  assertEquals(planAlert({ destination: "none", incident }).action, "skip");
});

Deno.test("sentry and email are config, and a missing destination is recorded", () => {
  const sentry = planAlert({
    destination: "sentry",
    sentryDsn: "https://public@example.test/1",
    incident,
    nowMs: 1_000,
  });
  assertEquals(sentry.action, "request");
  if (sentry.action === "request") {
    assertEquals(sentry.url, "https://example.test/api/1/envelope/");
    assertEquals(sentry.body.includes("public"), false);
    assertEquals(sentry.body.includes("push failed"), true);
  }
  assertEquals(planAlert({ destination: "sentry", incident }).action, "misconfigured");
  const email = planAlert({
    destination: "email",
    emailWebhook: "https://example.test/hooks/alerts",
    incident,
    nowMs: 1_000,
  });
  assertEquals(email.action, "request");
  assertEquals(planAlert({ destination: "email", incident }).action, "misconfigured");
});

Deno.test("the same fingerprint is skipped inside the window", async () => {
  const fingerprint = await alertFingerprint("flush_push_outbox", "push failed");
  assertEquals(fingerprint.length, 64);
  assertEquals(alertWithinWindow(1_000, 1_000 + 59 * 60 * 1000), true);
  assertEquals(alertWithinWindow(1_000, 1_000 + 61 * 60 * 1000), false);
  assertEquals(planAlert({
    destination: "email",
    emailWebhook: "https://example.test/hooks/alerts",
    incident: { ...incident, fingerprint },
    lastSentAtMs: 1_000,
    nowMs: 1_000 + 5 * 60 * 1000,
  }), { action: "skip", reason: "deduped" });
});
