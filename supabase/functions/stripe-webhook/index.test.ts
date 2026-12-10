// Edge tests for the Stripe webhook claim gate.
// Run: deno test --no-check --node-modules-dir=none --allow-env --allow-net --allow-read --no-lock supabase/functions/stripe-webhook/index.test.ts
//
// The signing secret and API keys below are fixtures. They are not live credentials.

const WEBHOOK_SECRET = "whsec_dGVzdF9wbGFjZWhvbGRlcg";
const SERVER = "http://127.0.0.1:8000/";

interface RpcCall {
  fn: string;
  args: Record<string, unknown>;
}

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

interface GateRow {
  status: "processing" | "processed" | "failed";
  lease: string;
}

const calls: RpcCall[] = [];
const rows = new Map<string, GateRow>();
const selects: Record<string, () => QueryResult> = {};

const servers: { shutdown(): Promise<void> }[] = [];
const originalServe = Deno.serve.bind(Deno);
Deno.serve = ((...args: unknown[]) => {
  const server = (originalServe as (...a: unknown[]) => { shutdown(): Promise<void> })(...args);
  servers.push(server);
  return server;
}) as typeof Deno.serve;

Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
Deno.env.set("SUPABASE_ANON_KEY", "test-anon-key");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-role");
Deno.env.set("STRIPE_SECRET_KEY", "sk_test_placeholder");
Deno.env.set("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);

const { adminClient, cryptoProvider, stripe } = await import("../_shared/clients.ts");
await import("./index.ts");

function installAdminStub(): void {
  function from(table: string) {
    const op = { kind: "select" as "select" | "update" };
    const run = (): QueryResult => {
      if (op.kind === "update") return { data: null, error: null };
      const select = selects[table];
      return select ? select() : { data: null, error: null };
    };
    const builder: Record<string, unknown> = {};
    builder.select = () => {
      op.kind = "select";
      return builder;
    };
    builder.update = () => {
      op.kind = "update";
      return builder;
    };
    builder.eq = () => builder;
    builder.neq = () => builder;
    builder.maybeSingle = () => Promise.resolve(run());
    builder.then = (
      resolve: (value: QueryResult) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve(run()).then(resolve, reject);
    return builder;
  }

  function rpc(fn: string, args: Record<string, unknown>) {
    calls.push({ fn, args });
    if (fn === "claim_stripe_event") {
      const id = String(args.p_id);
      const existing = rows.get(id);
      if (!existing || existing.status === "failed") {
        const lease = crypto.randomUUID();
        rows.set(id, { status: "processing", lease });
        return Promise.resolve({ data: { outcome: "claimed", lease }, error: null });
      }
      if (existing.status === "processed") {
        return Promise.resolve({ data: { outcome: "duplicate", lease: null }, error: null });
      }
      return Promise.resolve({ data: { outcome: "inflight", lease: null }, error: null });
    }
    if (fn === "complete_stripe_event") {
      const row = rows.get(String(args.p_id));
      if (!row || row.lease !== args.p_lease || row.status !== "processing") {
        return Promise.resolve({ data: false, error: null });
      }
      row.status = "processed";
      return Promise.resolve({ data: true, error: null });
    }
    if (fn === "release_stripe_event") {
      const row = rows.get(String(args.p_id));
      if (!row || row.lease !== args.p_lease || row.status !== "processing") {
        return Promise.resolve({ data: false, error: null });
      }
      row.status = "failed";
      return Promise.resolve({ data: true, error: null });
    }
    return Promise.resolve({ data: null, error: { message: `unexpected rpc ${fn}` } });
  }

  Object.defineProperty(adminClient, "from", { configurable: true, writable: true, value: from });
  Object.defineProperty(adminClient, "rpc", { configurable: true, writable: true, value: rpc });
}

installAdminStub();
console.error = () => {};

function assertEquals(actual: unknown, expected: unknown, label: string): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${label}: ${left} !== ${right}`);
}

function resetGate(next: Record<string, () => QueryResult>): void {
  calls.length = 0;
  rows.clear();
  for (const key of Object.keys(selects)) delete selects[key];
  Object.assign(selects, next);
}

function callsTo(fn: string): RpcCall[] {
  return calls.filter((call) => call.fn === fn);
}

async function post(event: unknown, secretKey: string): Promise<{ status: number; text: string }> {
  Deno.env.set("STRIPE_SECRET_KEY", secretKey);
  const payload = JSON.stringify(event);
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: WEBHOOK_SECRET,
    cryptoProvider,
  });
  const response = await fetch(SERVER, {
    method: "POST",
    headers: { "stripe-signature": signature, "content-type": "application/json" },
    body: payload,
  });
  return { status: response.status, text: await response.text() };
}

function paymentIntent(id: string, extras?: { kind?: string; orderId?: string; retailId?: string; livemode?: boolean }) {
  const metadata: Record<string, string> = {};
  if (extras?.kind) metadata.kind = extras.kind;
  if (extras?.retailId) {
    metadata.kind = "cart";
    metadata.retail_order_id = extras.retailId;
  } else {
    metadata.kind = extras?.kind ?? "bags";
    metadata.order_id = extras?.orderId ?? "a1111111-1111-4111-8111-111111111111";
  }
  metadata.user_id = "11111111-1111-4111-8111-111111111111";
  return {
    id,
    object: "event",
    type: "payment_intent.succeeded",
    livemode: extras?.livemode === true,
    data: {
      object: {
        id: "pi_test_lookup",
        object: "payment_intent",
        amount: 700,
        amount_received: 700,
        currency: "usd",
        customer: "cus_test_lookup",
        metadata,
      },
    },
  };
}

const laundryRow = {
  id: "a1111111-1111-4111-8111-111111111111",
  user_id: "11111111-1111-4111-8111-111111111111",
  amount_cents: 700,
  stripe_payment_intent_id: "pi_test_lookup",
  stripe_tip_payment_intent_id: null,
  pending_tip_cents: 0,
  paid: false,
  tip_cents: 0,
};

const dbError = (): QueryResult => ({
  data: null,
  error: { message: "canceling statement due to statement timeout" },
});

function assertReleased(eventId: string): void {
  const claims = callsTo("claim_stripe_event");
  const releases = callsTo("release_stripe_event");
  assertEquals(claims.length, 1, "claim calls");
  assertEquals(releases.length, 1, "release calls");
  assertEquals(callsTo("complete_stripe_event").length, 0, "complete calls");
  assertEquals(releases[0]?.args.p_id, eventId, "released event");
  assertEquals(releases[0]?.args.p_lease, rows.get(eventId)?.lease, "released lease");
  assertEquals(rows.get(eventId)?.status, "failed", "claim status");
}

Deno.test("payment_intent.succeeded orders select error returns 500 and releases the claim", async () => {
  const eventId = "evt_orders_lookup_error";
  resetGate({ orders: dbError });
  const response = await post(paymentIntent(eventId), "sk_test_placeholder");
  assertEquals(response.status, 500, "status");
  assertEquals(JSON.parse(response.text), { received: true, applied: false, duplicate: false }, "body");
  assertReleased(eventId);
});

Deno.test("payment_intent.succeeded profiles select error returns 500 and releases the claim", async () => {
  const eventId = "evt_profiles_lookup_error";
  resetGate({
    orders: () => ({ data: laundryRow, error: null }),
    profiles: dbError,
  });
  const response = await post(paymentIntent(eventId), "sk_test_placeholder");
  assertEquals(response.status, 500, "status");
  assertEquals(JSON.parse(response.text), { received: true, applied: false, duplicate: false }, "body");
  assertReleased(eventId);
});

Deno.test("payment_intent.succeeded retail_orders select error returns 500 and releases the claim", async () => {
  const eventId = "evt_retail_lookup_error";
  resetGate({ retail_orders: dbError });
  const response = await post(
    paymentIntent(eventId, { retailId: "r1111111-1111-4111-8111-111111111111" }),
    "sk_test_placeholder",
  );
  assertEquals(response.status, 500, "status");
  assertEquals(JSON.parse(response.text), { received: true, applied: false, duplicate: false }, "body");
  assertReleased(eventId);
});

Deno.test("payment_intent.succeeded with a missing order row returns 200 applied false", async () => {
  const eventId = "evt_orders_missing";
  resetGate({ orders: () => ({ data: null, error: null }) });
  const response = await post(paymentIntent(eventId), "sk_test_placeholder");
  assertEquals(response.status, 200, "status");
  assertEquals(JSON.parse(response.text), { received: true, applied: false, duplicate: false }, "body");
  assertEquals(callsTo("release_stripe_event").length, 0, "release calls");
  assertEquals(callsTo("complete_stripe_event").length, 1, "complete calls");
  assertEquals(rows.get(eventId)?.status, "processed", "missing row is not retried");
});

Deno.test("setup_intent.succeeded orders select error returns 500 and releases the claim", async () => {
  const eventId = "evt_setup_lookup_error";
  resetGate({ orders: dbError });
  const response = await post({
    id: eventId,
    object: "event",
    type: "setup_intent.succeeded",
    livemode: false,
    data: {
      object: {
        id: "seti_test_lookup",
        object: "setup_intent",
        status: "succeeded",
        customer: "cus_test_lookup",
        payment_method: "pm_test_lookup",
        metadata: {
          kind: "laundry_setup",
          order_id: "a1111111-1111-4111-8111-111111111111",
          user_id: "11111111-1111-4111-8111-111111111111",
        },
      },
    },
  }, "sk_test_placeholder");
  assertEquals(response.status, 500, "status");
  assertEquals(JSON.parse(response.text), { received: true, applied: false, duplicate: false }, "body");
  assertReleased(eventId);
});

Deno.test("a redelivery after the order lookup recovers returns 200 applied true", async () => {
  const eventId = "evt_orders_retry";
  let down = true;
  resetGate({
    orders: () => (down ? dbError() : { data: laundryRow, error: null }),
    profiles: () => ({ data: { stripe_customer_id: "cus_test_lookup" }, error: null }),
  });
  const first = await post(paymentIntent(eventId), "sk_test_placeholder");
  assertEquals(first.status, 500, "first status");
  assertReleased(eventId);

  down = false;
  calls.length = 0;
  const second = await post(paymentIntent(eventId), "sk_test_placeholder");
  assertEquals(second.status, 200, "second status");
  assertEquals(JSON.parse(second.text), { received: true, applied: true, duplicate: false }, "second body");
  assertEquals(callsTo("complete_stripe_event").length, 1, "complete on recovery");
  assertEquals(callsTo("release_stripe_event").length, 0, "no release on recovery");
  assertEquals(rows.get(eventId)?.status, "processed", "processed after recovery");
});

Deno.test("a test-mode event with an sk_live key returns 400 and does not claim", async () => {
  resetGate({});
  const response = await post(paymentIntent("evt_live_key_test_event", { livemode: false }), "sk_live_placeholder");
  assertEquals(response.status, 400, "status");
  if (!response.text.includes("Livemode does not match")) {
    throw new Error(`unexpected body: ${response.text}`);
  }
  assertEquals(callsTo("claim_stripe_event").length, 0, "claim calls");
});

Deno.test("a live event with an sk_test key returns 400 and does not claim", async () => {
  resetGate({});
  const response = await post(paymentIntent("evt_test_key_live_event", { livemode: true }), "sk_test_placeholder");
  assertEquals(response.status, 400, "status");
  if (!response.text.includes("Livemode does not match")) {
    throw new Error(`unexpected body: ${response.text}`);
  }
  assertEquals(callsTo("claim_stripe_event").length, 0, "claim calls");
});

Deno.test("an rk_ key or an empty STRIPE_SECRET_KEY returns 400 and does not claim, because livemodeMatchesKey rejects every key that is not sk_test_ or sk_live_", async () => {
  for (const secretKey of ["rk_test_placeholder", ""]) {
    for (const livemode of [false, true]) {
      resetGate({});
      const response = await post(
        paymentIntent(`evt_bad_key_${secretKey || "empty"}_${livemode}`, { livemode }),
        secretKey,
      );
      assertEquals(response.status, 400, `status for ${secretKey || "empty"} livemode=${livemode}`);
      if (!response.text.includes("Livemode does not match")) {
        throw new Error(`unexpected body: ${response.text}`);
      }
      assertEquals(callsTo("claim_stripe_event").length, 0, "claim calls");
    }
  }
});

Deno.test("shutdown webhook server", async () => {
  await servers[0]?.shutdown();
});
