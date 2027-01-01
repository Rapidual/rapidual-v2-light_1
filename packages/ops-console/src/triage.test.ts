import { describe, expect, it } from "vitest";
import { emptySnapshotInput } from "./snapshot.ts";
import { buildTriageQueue } from "./triage.ts";

describe("triage and claims queue", () => {
  const now = new Date("2026-12-28T20:00:00.000Z");

  it("returns an empty inbox when there are no open reports", () => {
    const queue = buildTriageQueue(emptySnapshotInput(now));
    expect(queue.openCount).toBe(0);
    expect(queue.items).toEqual([]);
  });

  it("unifies a rewash request with a 48-hour checklist", () => {
    const input = emptySnapshotInput(now);
    input.claims = [{
      id: "c1",
      order_id: "o1",
      user_id: "u1",
      issue: "redo",
      wants: "rewash",
      status: "open",
      created_at: "2026-12-28T18:00:00.000Z",
      details: "Collar still stained",
    }];
    input.profiles = [{ id: "u1", full_name: "Casey Nguyen" }];
    input.deliveredAtByOrder = { o1: "2026-12-28T10:00:00.000Z" };
    const queue = buildTriageQueue(input);
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0]?.kind).toBe("rewash");
    expect(queue.items[0]?.customerLabel).toBe("Casey");
    expect(queue.items[0]?.careWindowOpen).toBe(true);
    expect(queue.items[0]?.checklist.some((step) => step.id === "window")).toBe(true);
  });

  it("caps damage remaining at $100 and never shows a street or phone", () => {
    const input = emptySnapshotInput(now);
    input.claims = [{
      id: "c2",
      order_id: "o2",
      user_id: "u2",
      issue: "damage",
      wants: "damage",
      asked_cents: 8000,
      decided_cents: 2500,
      status: "open",
      created_at: "2026-12-28T18:00:00.000Z",
    }];
    const item = buildTriageQueue(input).items[0];
    expect(item?.kind).toBe("damage_claim");
    expect(item?.capCents).toBe(10000);
    expect(item?.capRemainingCents).toBe(7500);
    expect(JSON.stringify(item)).not.toMatch(/321/);
  });

  it("closes the care window after 48 hours", () => {
    const input = emptySnapshotInput(now);
    input.claims = [{
      id: "c3",
      order_id: "o3",
      issue: "redo",
      wants: "refund",
      status: "open",
      created_at: "2026-12-28T18:00:00.000Z",
    }];
    input.deliveredAtByOrder = { o3: "2026-12-26T10:00:00.000Z" };
    expect(buildTriageQueue(input).items[0]?.careWindowOpen).toBe(false);
  });

  it("includes open ops alerts beside customer reports", () => {
    const input = emptySnapshotInput(now);
    input.alerts = [{
      id: "a1",
      kind: "late_stop",
      issue: "late",
      details: "Late stop on laundry pickup",
      status: "open",
      created_at: "2026-12-28T19:00:00.000Z",
      customer_name: "Ops",
    }];
    const queue = buildTriageQueue(input);
    expect(queue.items[0]?.kind).toBe("ops_alert");
    expect(queue.items[0]?.source).toBe("ops");
  });
});
