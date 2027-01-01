import { describe, expect, it } from "vitest";
import { SEEDED_RATE_SCHEDULES } from "../../../packages/driver-compliance/src/index.ts";
import { handleRequest, type Deps } from "./handler.ts";

function world(over: Partial<Deps> = {}) {
  const finalized: string[] = [];
  const deps: Deps = {
    enabled: async () => true,
    caller: async () => ({ id: "driver-1", isAdmin: false }),
    rates: async () => SEEDED_RATE_SCHEDULES,
    quarterMinutes: async () => 600,
    finalize: async (row) => { finalized.push(row.periodStart); },
    ...over,
  };
  const post = (body: unknown) => handleRequest(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }), deps);
  return { finalized, post };
}

const payload = {
  periodStart: "2026-12-28",
  segments: [{ date: "2026-12-28", engagedMinutes: 600, engagedMiles: 100 }],
  baseEarningsCents: 20_000,
  tipsCents: 1_500,
};

describe("driver-prop22-calc", () => {
  it("returns the itemized statement and excludes tips from the top-up", async () => {
    const { post } = world();
    const response = await post(payload);
    expect(response.status).toBe(200);
    const body = await response.json() as { statement: { prop22AdjustmentCents: number; tipsCents: number } };
    expect(body.statement.prop22AdjustmentCents).toBe(3_980);
    expect(body.statement.tipsCents).toBe(1_500);
  });

  it("does nothing while the switch is off", async () => {
    const { post } = world({ enabled: async () => false });
    expect((await post(payload)).status).toBe(409);
  });

  it("lets only an admin finalize a period", async () => {
    const driver = world();
    expect((await driver.post({ ...payload, finalize: true })).status).toBe(403);
    const admin = world({ caller: async () => ({ id: "admin-1", isAdmin: true }) });
    expect((await admin.post({ ...payload, driverId: "driver-1", finalize: true })).status).toBe(200);
    expect(admin.finalized).toEqual(["2026-12-28"]);
  });
});
