import { describe, expect, it } from "vitest";
import {
  deliverStripeEvent,
  livemodeMatchesKey,
  parseStripeClaim,
  queryData,
  webhookDelivery,
  type StripeEventGate,
  type HandlerResult,
} from "./stripeEvents.ts";
import { walletSetupRecordsMismatch } from "./webhookFailure.ts";

interface Row {
  status: "processing" | "processed" | "failed" | "mismatch";
  lease: string;
  updatedAt: number;
}

/**
 * In-memory stand-in for claim_stripe_event / complete / release.
 * Claims are serialized the way the unique primary key serializes two deliveries.
 */
function memoryGate(now = () => Date.now()): StripeEventGate & { rows: Map<string, Row> } {
  const rows = new Map<string, Row>();
  let chain = Promise.resolve();
  const lock = <T>(fn: () => T): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  let seq = 0;
  return {
    rows,
    claim(id) {
      return lock(() => {
        const row = rows.get(id);
        if (!row) {
          const lease = `lease-${++seq}`;
          rows.set(id, { status: "processing", lease, updatedAt: now() });
          return { outcome: "claimed" as const, lease };
        }
        if (row.status === "processed" || row.status === "mismatch") {
          return { outcome: "duplicate" as const, lease: null };
        }
        if (row.status === "failed" || now() - row.updatedAt > 120_000) {
          const lease = `lease-${++seq}`;
          rows.set(id, { status: "processing", lease, updatedAt: now() });
          return { outcome: "claimed" as const, lease };
        }
        return { outcome: "inflight" as const, lease: null };
      });
    },
    complete(id, lease, outcome) {
      return lock(() => {
        const row = rows.get(id);
        if (!row || row.lease !== lease || row.status !== "processing") return false;
        row.status = outcome === "mismatch" ? "mismatch" : "processed";
        row.updatedAt = now();
        return true;
      });
    },
    release(id, lease) {
      return lock(() => {
        const row = rows.get(id);
        if (!row || row.lease !== lease || row.status !== "processing") return;
        row.status = "failed";
        row.updatedAt = now();
      });
    },
  };
}

describe("deliverStripeEvent", () => {
  it("runs the handler once and skips a second delivery of the same event id", async () => {
    const gate = memoryGate();
    let runs = 0;
    const handle = async (): Promise<HandlerResult> => {
      runs += 1;
      return { ok: true };
    };
    const first = await deliverStripeEvent("evt_1", "payment_intent.succeeded", gate, handle);
    const second = await deliverStripeEvent("evt_1", "payment_intent.succeeded", gate, handle);
    expect(first).toEqual({ httpStatus: 200, applied: true, duplicate: false });
    expect(second).toEqual({ httpStatus: 200, applied: false, duplicate: true });
    expect(runs).toBe(1);
    expect(gate.rows.get("evt_1")?.status).toBe("processed");
  });

  it("lets only one of five overlapping deliveries settle the event", async () => {
    const gate = memoryGate();
    let runs = 0;
    const deliveries = await Promise.all(
      Array.from({ length: 5 }, () =>
        deliverStripeEvent("evt_race", "payment_intent.succeeded", gate, async () => {
          runs += 1;
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { ok: true };
        }),
      ),
    );
    expect(runs).toBe(1);
    expect(deliveries.filter((delivery) => delivery.applied)).toHaveLength(1);
    expect(deliveries.filter((delivery) => delivery.duplicate || delivery.httpStatus === 500)).toHaveLength(4);
    expect(gate.rows.get("evt_race")?.status).toBe("processed");
  });

  it("releases the lease when the handler asks for a retry, then a redelivery can succeed", async () => {
    const gate = memoryGate();
    let runs = 0;
    const failed = await deliverStripeEvent("evt_retry", "payment_intent.succeeded", gate, async () => {
      runs += 1;
      return { ok: false, retry: true };
    });
    expect(failed.httpStatus).toBe(500);
    expect(gate.rows.get("evt_retry")?.status).toBe("failed");
    const retried = await deliverStripeEvent("evt_retry", "payment_intent.succeeded", gate, async () => {
      runs += 1;
      return { ok: true };
    });
    expect(retried).toEqual({ httpStatus: 200, applied: true, duplicate: false });
    expect(runs).toBe(2);
    expect(gate.rows.get("evt_retry")?.status).toBe("processed");
  });

  it("releases the lease when the handler throws so the event stays retryable", async () => {
    const gate = memoryGate();
    await expect(
      deliverStripeEvent("evt_throw", "payment_intent.succeeded", gate, async () => {
        throw new Error("orders update failed");
      }),
    ).rejects.toThrow("orders update failed");
    expect(gate.rows.get("evt_throw")?.status).toBe("failed");
    const retried = await deliverStripeEvent("evt_throw", "payment_intent.succeeded", gate, async () => ({ ok: true }));
    expect(retried.applied).toBe(true);
    expect(gate.rows.get("evt_throw")?.status).toBe("processed");
  });

  it("records an ignored event type without running it twice", async () => {
    const gate = memoryGate();
    let runs = 0;
    const ignored = async (): Promise<HandlerResult> => {
      runs += 1;
      return { ok: false };
    };
    for (const eventType of ["charge.refunded", "payment_intent.payment_failed", "customer.created"]) {
      const first = await deliverStripeEvent(`evt_${eventType}`, eventType, gate, ignored);
      const second = await deliverStripeEvent(`evt_${eventType}`, eventType, gate, ignored);
      expect(first).toEqual({ httpStatus: 200, applied: false, duplicate: false });
      expect(second.duplicate).toBe(true);
      expect(gate.rows.get(`evt_${eventType}`)?.status).toBe("processed");
    }
    expect(runs).toBe(3);
  });

  it("does not run the handler while another worker still holds the lease", async () => {
    const gate = memoryGate();
    let started = false;
    const first = deliverStripeEvent("evt_hold", "payment_intent.succeeded", gate, async () => {
      started = true;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return { ok: true };
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(started).toBe(true);
    let ran = false;
    const overlap = await deliverStripeEvent("evt_hold", "payment_intent.succeeded", gate, async () => {
      ran = true;
      return { ok: true };
    });
    expect(overlap.httpStatus).toBe(500);
    expect(ran).toBe(false);
    await first;
  });

  it("processes a wallet setup intent and does not record an error", async () => {
    const gate = memoryGate();
    const records: string[] = [];
    const metadata = {};
    const delivery = await deliverStripeEvent("evt_wallet", "setup_intent.succeeded", gate, async () => {
      if (walletSetupRecordsMismatch(metadata)) {
        records.push("unexpected setup");
        return { ok: false, outcome: "mismatch" };
      }
      return { ok: true, outcome: "ignored" };
    });
    expect(delivery).toEqual({ httpStatus: 200, applied: true, duplicate: false });
    expect(gate.rows.get("evt_wallet")?.status).toBe("processed");
    expect(records).toEqual([]);
    const again = await deliverStripeEvent("evt_wallet", "setup_intent.succeeded", gate, async () => ({
      ok: true,
      outcome: "ignored",
    }));
    expect(again).toEqual({ httpStatus: 200, applied: false, duplicate: true });
    expect(gate.rows.get("evt_wallet")?.status).toBe("processed");
  });

  it("completes a mismatch as mismatch, not processed, and retries when the row was not recorded", async () => {
    const gate = memoryGate();
    const recorded = await deliverStripeEvent("evt_mismatch", "payment_intent.succeeded", gate, async () => ({
      ok: false,
      outcome: "mismatch",
    }));
    expect(recorded).toEqual({ httpStatus: 200, applied: false, duplicate: false });
    expect(gate.rows.get("evt_mismatch")?.status).toBe("mismatch");
    const again = await deliverStripeEvent("evt_mismatch", "payment_intent.succeeded", gate, async () => ({
      ok: true,
    }));
    expect(again.duplicate).toBe(true);
    expect(gate.rows.get("evt_mismatch")?.status).toBe("mismatch");

    const failed = await deliverStripeEvent("evt_unrecorded", "payment_intent.succeeded", gate, async () => ({
      ok: false,
      retry: true,
    }));
    expect(failed).toEqual({ httpStatus: 500, applied: false, duplicate: false });
    expect(gate.rows.get("evt_unrecorded")?.status).toBe("failed");
  });

  it("returns 500 when the processed write loses the lease", async () => {
    const gate = memoryGate();
    const delivery = await deliverStripeEvent("evt_lost", "payment_intent.succeeded", gate, async () => ({ ok: true }));
    expect(delivery.httpStatus).toBe(200);
    const lost = await deliverStripeEvent("evt_lost2", "payment_intent.succeeded", {
      ...gate,
      complete: async () => false,
    }, async () => ({ ok: true }));
    expect(lost).toEqual({ httpStatus: 500, applied: false, duplicate: false });
  });
});

describe("database lookup errors", () => {
  it("releases the claim and returns 5xx when a lookup hits a database error", async () => {
    const gate = memoryGate();
    const delivery = await webhookDelivery("evt_db", "payment_intent.succeeded", gate, async () => {
      queryData<{ id: string }>({
        data: null,
        error: { message: "canceling statement due to statement timeout" },
      });
      return { ok: true };
    });
    expect(delivery).toEqual({ httpStatus: 500, applied: false, duplicate: false });
    expect(gate.rows.get("evt_db")?.status).toBe("failed");
    const retried = await webhookDelivery("evt_db", "payment_intent.succeeded", gate, async () => ({ ok: true }));
    expect(retried).toEqual({ httpStatus: 200, applied: true, duplicate: false });
  });

  it("treats a missing row as empty and a database error as retryable", () => {
    expect(queryData({ data: null, error: null })).toBeNull();
    expect(() => queryData({ data: null, error: { message: "connection reset" } })).toThrow(/connection reset/);
  });
});

describe("livemodeMatchesKey", () => {
  it("accepts a test event on a test key and a live event on a live key", () => {
    expect(livemodeMatchesKey(false, "sk_test_51")).toBe(true);
    expect(livemodeMatchesKey(true, "sk_live_51")).toBe(true);
    expect(livemodeMatchesKey(true, "sk_test_51")).toBe(false);
    expect(livemodeMatchesKey(false, "sk_live_51")).toBe(false);
    expect(livemodeMatchesKey(false, "")).toBe(false);
    expect(livemodeMatchesKey(false, "rk_test_51")).toBe(false);
  });
});

describe("parseStripeClaim", () => {
  it("accepts a claimed lease and rejects a claim with no lease", () => {
    expect(parseStripeClaim({ outcome: "duplicate", lease: null })).toEqual({
      outcome: "duplicate",
      lease: null,
    });
    expect(parseStripeClaim({ outcome: "claimed", lease: "11111111-1111-4111-8111-111111111111" }).lease).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(() => parseStripeClaim({ outcome: "claimed", lease: null })).toThrow(/lease/);
    expect(() => parseStripeClaim({ outcome: "nope" })).toThrow(/claim/);
  });
});
