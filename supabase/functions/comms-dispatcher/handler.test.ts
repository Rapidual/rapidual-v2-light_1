import { describe, expect, it } from "vitest";
import { signBody } from "../_shared/signedJob.ts";
import { handleDispatch, type ClaimedRow, type DispatcherDeps } from "./handler.ts";
import { DEFAULT_PREFERENCES } from "../../../packages/notifications/src/index.ts";

const NOW = new Date("2026-12-26T20:00:00Z"); // 12:00 PM PT
const SECRET = "comms-test-secret";

function claimed(over: Partial<ClaimedRow> = {}): ClaimedRow {
  return {
    id: "out-1",
    idempotency_key: "11111111-1111-4111-8111-111111111111:out_for_delivery:push",
    order_id: "11111111-1111-4111-8111-111111111111",
    user_id: "user-1",
    milestone: "out_for_delivery",
    channel: "push",
    status: "sending",
    attempt_count: 0,
    next_attempt_at: NOW.toISOString(),
    provider_message_id: null,
    error_code: null,
    facts: { driverName: "Alex" },
    ...over,
  };
}

function world(over: Partial<DispatcherDeps> = {}): { deps: DispatcherDeps; finished: DispatcherDeps["finish"] extends (i: infer I) => Promise<void> ? I[] : never } {
  const finished: Array<{ id: string; status: string; attemptCount: number; nextAttemptAt: string | null; providerMessageId: string | null; errorCode: string | null }> = [];
  const deps: DispatcherDeps = {
    secret: SECRET,
    now: () => NOW,
    flag: async () => ({ enabled: true }),
    claim: async () => [claimed()],
    preferences: async () => ({ ...DEFAULT_PREFERENCES }),
    contact: async () => ({ pushToken: "tok", phone: "+17145550100", email: "casey@example.test" }),
    finish: async (input) => { finished.push(input); },
    deactivateToken: async () => {},
    env: { COMMS_DRY_RUN: "1" },
    ...over,
  };
  return { deps, finished };
}

async function call(deps: DispatcherDeps, secret = SECRET) {
  const body = JSON.stringify({ requested_at: Math.floor(NOW.getTime() / 1000) });
  return handleDispatch(new Request("http://local/", {
    method: "POST",
    body,
    headers: { "x-job-signature": await signBody(body, secret) },
  }), deps);
}

describe("comms-dispatcher", () => {
  it("refuses an unsigned request", async () => {
    const { deps } = world();
    const response = await handleDispatch(new Request("http://local/", { method: "POST", body: "{}" }), deps);
    expect(response.status).toBe(403);
  });

  it("does nothing while the feature flag is off", async () => {
    const { deps, finished } = world({ flag: async () => ({ enabled: false }) });
    const response = await call(deps);
    expect(await response.json()).toMatchObject({ ok: true, skipped: true, code: "off" });
    expect(finished).toEqual([]);
  });

  it("sends a claimed row in dry-run and records the provider id", async () => {
    const { deps, finished } = world();
    const response = await call(deps);
    expect(response.status).toBe(200);
    expect(finished[0]?.status).toBe("sent");
    expect(finished[0]?.providerMessageId).toContain("dry_push_");
  });
});
