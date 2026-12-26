import { describe, expect, it } from "vitest";
import { containsSecret, redactEmail, redactPhone } from "./redact.ts";
import { buildOpsSnapshot, emptySnapshotInput, formatOpsSnapshot } from "./snapshot.ts";

describe("ops snapshot formatting", () => {
  it("formats an empty live snapshot with honest zeros", () => {
    const snapshot = buildOpsSnapshot(emptySnapshotInput(new Date("2026-12-28T18:00:00.000Z")));
    const formatted = formatOpsSnapshot(snapshot);
    expect(formatted.liveOrders).toBe(0);
    expect(formatted.openTriage).toBe(0);
    expect(formatted.slaBreach).toBe(0);
    expect(snapshot.dispatch.orders).toEqual([]);
    expect(snapshot.triage.items).toEqual([]);
  });

  it("redacts phones and emails", () => {
    expect(redactPhone("(949) 555-0199")).toBe("•••-•••-0199");
    expect(redactEmail("casey@example.test")).toBe("c•••@example.test");
  });

  it("refuses to treat a secret-shaped string as safe", () => {
    expect(containsSecret("sk_live_example")).toBe(true);
    expect(containsSecret({ note: "all clear" })).toBe(false);
  });

  it("includes webhook health without event payloads", () => {
    const input = emptySnapshotInput(new Date("2026-12-28T18:00:00.000Z"));
    input.stripeEvents = [
      { id: "evt_1", status: "processed", event_type: "payment_intent.succeeded" },
      { id: "evt_2", status: "mismatch", event_type: "payment_intent.succeeded" },
    ];
    input.migrationVersion = "0106";
    input.functionReachability = [{ name: "founder-ops-console", ok: true, detail: "reachable" }];
    const snapshot = buildOpsSnapshot(input);
    const webhook = snapshot.health.checks.find((check) => check.id === "webhooks");
    expect(webhook?.tone).toBe("fail");
    expect(webhook?.detail).toMatch(/1 mismatch/);
    expect(snapshot.health.migrationVersion).toBe("0106");
    expect(JSON.stringify(snapshot)).not.toMatch(/sk_live|service_role/);
  });
});
