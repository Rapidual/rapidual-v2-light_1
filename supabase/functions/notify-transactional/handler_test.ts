import { assertEquals } from "jsr:@std/assert@1";
import { signBody } from "../_shared/signedJob.ts";
import { DryRunApnsAdapter } from "../_shared/notify/adapters/apns.ts";
import { DryRunEmailAdapter } from "../_shared/notify/adapters/email.ts";
import { MemoryIdempotencyStore } from "../_shared/notify/idempotency.ts";
import { handleRequest, type HandlerDeps } from "./handler.ts";

const ORDER = "a4600000-0000-4000-8000-00000000ab12";
const USER = "b4600000-0000-4000-8000-000000000001";
const NOW = new Date("2027-01-08T18:00:00Z");
const SECRET = "test-only-not-a-secret";

function world(over: Partial<HandlerDeps> = {}): { deps: HandlerDeps; push: DryRunApnsAdapter; email: DryRunEmailAdapter } {
  const push = new DryRunApnsAdapter();
  const email = new DryRunEmailAdapter();
  const store = new MemoryIdempotencyStore();
  const deps: HandlerDeps = {
    secret: SECRET,
    now: () => NOW,
    setting: () => Promise.resolve({ enabled: true, push: true, email: true }),
    env: () => undefined,
    isAdmin: () => Promise.resolve(false),
    pipeline: (flags) => ({
      flags,
      store,
      push,
      email,
      from: "Rapidual <hello@example.test>",
      escalateTo: null,
      tokensFor: () => Promise.resolve(["aa".repeat(32)]),
      heldFor: () => Promise.resolve(null),
    }),
    loadOrder: () => Promise.resolve({ orderId: ORDER, userId: USER, customerEmail: "casey@example.test", customerName: "Casey Customer", bagCount: 2 }),
    loadClaim: () => Promise.resolve({ claimId: ORDER, orderId: ORDER, userId: USER, customerEmail: "casey@example.test", issue: "late", details: "Still waiting." }),
    scanFeedback: () => Promise.resolve([]),
    scanEscalations: () => Promise.resolve([]),
    ...over,
  };
  return { deps, push, email };
}

async function call(deps: HandlerDeps, body: unknown, over: { secret?: string; at?: Date } = {}) {
  const raw = JSON.stringify({ ...(body as object), requested_at: Math.floor((over.at ?? NOW).getTime() / 1000) });
  return handleRequest(new Request("http://local/", {
    method: "POST",
    body: raw,
    headers: { "x-notify-signature": await signBody(raw, over.secret ?? SECRET) },
  }), deps);
}

Deno.test("the engine stays off when the switch is missing", async () => {
  const w = world({ setting: () => Promise.resolve(null) });
  const res = await call(w.deps, { action: "dispatch", event: "order.confirmed", orderId: ORDER });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, enabled: false, flags: { enabled: false, push: false, email: false }, sent: false, reason: "txn_notify is off" });
  assertEquals(w.push.sent.length, 0);
  assertEquals(w.email.sent.length, 0);
});

Deno.test("a signed dispatch sends once", async () => {
  const w = world();
  const first = await call(w.deps, { action: "dispatch", event: "order.confirmed", orderId: ORDER });
  assertEquals(first.status, 200);
  const body = await first.json() as { enabled: boolean; channels: { channel: string; result: { ok: boolean } | null }[] };
  assertEquals(body.enabled, true);
  assertEquals(w.push.sent.length, 1);
  assertEquals(w.email.sent.length, 1);
  const second = await call(w.deps, { action: "dispatch", event: "order.confirmed", orderId: ORDER });
  const again = await second.json() as { channels: { skipped: string | null }[] };
  assertEquals(again.channels.every((c) => c.skipped === "already sent" || c.skipped === "escalations are email"), true);
  assertEquals(w.email.sent.length, 1);
});

Deno.test("an unsigned or badly signed request sends nothing", async () => {
  const w = world();
  assertEquals((await handleRequest(new Request("http://local/", { method: "POST", body: "{}" }), w.deps)).status, 403);
  assertEquals((await call(w.deps, { action: "dispatch", event: "order.confirmed", orderId: ORDER }, { secret: "wrong" })).status, 403);
  assertEquals(w.email.sent.length, 0);
});

Deno.test("an admin can read status while the switch is off", async () => {
  const w = world({ isAdmin: () => Promise.resolve(true), setting: () => Promise.resolve(null) });
  const res = await handleRequest(new Request("http://local/", {
    method: "POST",
    body: JSON.stringify({ action: "status" }),
    headers: { Authorization: "Bearer admin" },
  }), w.deps);
  assertEquals(res.status, 200);
  const body = await res.json() as { flags: { enabled: boolean } };
  assertEquals(body.flags.enabled, false);
});
