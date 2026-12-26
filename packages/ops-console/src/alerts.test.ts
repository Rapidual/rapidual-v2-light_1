import { describe, expect, it } from "vitest";
import { jobSla, laundrySla, shopSla } from "./alerts.ts";
import { buildDispatchOverview } from "./dispatch.ts";
import { emptySnapshotInput } from "./snapshot.ts";

describe("SLA alert evaluation", () => {
  const now = new Date("2026-12-28T20:00:00.000Z");

  it("breaches a laundry pickup more than an hour past its scheduled time", () => {
    const sla = laundrySla({
      id: "o1",
      stage: "scheduled",
      scheduled_for: "2026-12-28T18:00:00.000Z",
      zip: "92660",
    }, now);
    expect(sla.risk).toBe("breach");
    expect(sla.reason).toMatch(/Pickup window/);
  });

  it("watches a pickup whose window just ended", () => {
    const sla = laundrySla({
      id: "o1",
      stage: "scheduled",
      scheduled_for: "2026-12-28T19:30:00.000Z",
      zip: "92660",
    }, now);
    expect(sla.risk).toBe("watch");
  });

  it("breaches payment_needed even when the pickup is still ahead", () => {
    const sla = laundrySla({
      id: "o1",
      stage: "washing",
      payment_status: "payment_needed",
      scheduled_for: "2026-12-29T18:00:00.000Z",
    }, now);
    expect(sla.risk).toBe("breach");
    expect(sla.reason).toMatch(/Payment/);
  });

  it("breaches an on-demand search that has run 8 minutes", () => {
    const sla = jobSla({
      id: "j1",
      mode: "on_demand",
      state: "offering",
      search_started_at: "2026-12-28T19:51:00.000Z",
    }, now);
    expect(sla.risk).toBe("breach");
  });

  it("watches a shop order still waiting on stores after 30 minutes", () => {
    const sla = shopSla({
      id: "s1",
      state: "placed",
      zip: "92660",
      created_at: "2026-12-28T19:20:00.000Z",
    }, now);
    expect(sla.risk).toBe("watch");
  });

  it("builds an empty live board with zero counts when nothing is active", () => {
    const overview = buildDispatchOverview(emptySnapshotInput(now));
    expect(overview.activeCount).toBe(0);
    expect(overview.orders).toEqual([]);
    expect(overview.slaBreach).toBe(0);
    expect(overview.washhq.atWashHq).toBe(0);
    expect(overview.drivers.online).toBe(0);
  });

  it("counts WashHQ bags and flags stuck custody", () => {
    const input = emptySnapshotInput(now);
    input.bags = [
      { id: "b1", custody: "washing", custody_at: "2026-12-27T20:00:00.000Z" },
      { id: "b2", custody: "ready", custody_at: "2026-12-28T19:00:00.000Z" },
    ];
    const overview = buildDispatchOverview(input);
    expect(overview.washhq.washing).toBe(1);
    expect(overview.washhq.ready).toBe(1);
    expect(overview.washhq.stuckOverHours).toBe(1);
  });
});
