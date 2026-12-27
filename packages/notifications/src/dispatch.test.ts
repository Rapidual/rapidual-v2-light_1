import { describe, expect, it } from "vitest";
import { createDryRunAdapters } from "./adapters/dryRun.ts";
import { dispatchOutboxRow } from "./dispatch.ts";
import { idempotencyKey } from "./idempotency.ts";
import { DEFAULT_PREFERENCES, type OutboxRow } from "./types.ts";
import { pacificCivil } from "@rapidual/shared";
import type { ChannelAdapters } from "./adapters/types.ts";

function atPacificHour(hour: number): Date {
  const wanted = { year: 2026, month: 12, day: 26, hour, minute: 30, second: 0 };
  let utc = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
  for (let i = 0; i < 4; i += 1) {
    const seen = pacificCivil(new Date(utc));
    const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    const target = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
    utc -= seenUtc - target;
  }
  return new Date(utc);
}

const ORDER = "11111111-1111-4111-8111-111111111111";

function row(over: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: "row-1",
    idempotencyKey: idempotencyKey(ORDER, "out_for_delivery", "push"),
    orderId: ORDER,
    userId: "user-1",
    milestone: "out_for_delivery",
    channel: "push",
    status: "pending",
    attemptCount: 0,
    nextAttemptAt: null,
    providerMessageId: null,
    errorCode: null,
    facts: { orderId: ORDER, driverName: "Alex" },
    ...over,
  };
}

const contact = { pushToken: "device-token", bundleId: "com.rapidual.consumer", phone: "+17145550100", email: "casey@example.test" };

describe("outbox dispatch", () => {
  it("sends once and records the provider id", async () => {
    const outcome = await dispatchOutboxRow({
      now: atPacificHour(11),
      row: row(),
      prefs: DEFAULT_PREFERENCES,
      contact,
      adapters: createDryRunAdapters(),
    });
    expect(outcome.status).toBe("sent");
    expect(outcome.providerMessageId).toContain("dry_push_");
  });

  it("does not send a second time for the same idempotency key", async () => {
    const outcome = await dispatchOutboxRow({
      now: atPacificHour(11),
      row: row({ status: "sent", providerMessageId: "already" }),
      prefs: DEFAULT_PREFERENCES,
      contact,
      adapters: createDryRunAdapters(),
    });
    expect(outcome.reason).toBe("already_sent");
    expect(outcome.providerMessageId).toBe("already");
  });

  it("retries a transient provider error with backoff", async () => {
    const adapters: ChannelAdapters = {
      ...createDryRunAdapters(),
      push: {
        channel: "push",
        async send() {
          return { ok: false, dryRun: false, errorCode: "http_503", errorMessage: "busy", failureClass: "transient" };
        },
      },
    };
    const now = atPacificHour(11);
    const outcome = await dispatchOutboxRow({ now, row: row(), prefs: DEFAULT_PREFERENCES, contact, adapters });
    expect(outcome.status).toBe("failed");
    expect(outcome.attemptCount).toBe(1);
    expect(outcome.nextAttemptAt).toBe(new Date(now.getTime() + 60_000).toISOString());
  });

  it("dead-letters an unregistered APNs token and asks to deactivate it", async () => {
    const adapters: ChannelAdapters = {
      ...createDryRunAdapters(),
      push: {
        channel: "push",
        async send() {
          return {
            ok: false,
            dryRun: false,
            errorCode: "Unregistered",
            errorMessage: "Unregistered",
            failureClass: "permanent",
            deactivateToken: true,
          };
        },
      },
    };
    const outcome = await dispatchOutboxRow({
      now: atPacificHour(11),
      row: row(),
      prefs: DEFAULT_PREFERENCES,
      contact,
      adapters,
    });
    expect(outcome.status).toBe("dead");
    expect(outcome.deactivateToken).toBe(true);
    expect(outcome.errorCode).toBe("Unregistered");
  });
});
