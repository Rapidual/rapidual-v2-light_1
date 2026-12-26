import { describe, expect, it } from "vitest";
import { handleStation, type StationBag, type StationBin, type StationDeps } from "./handler.ts";

function bag(partial: Partial<StationBag> = {}): StationBag {
  return {
    bagId: "11111111-1111-4111-8111-111111111111",
    tagId: "RPL-7KQ4WMXR-B1",
    orderId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeffff9f3a",
    seq: 1,
    bagCount: 2,
    custody: "at_washhq",
    recorded: false,
    stage: "intake",
    heldFrom: null,
    binCode: null,
    operatorId: null,
    washCostCents: 0,
    slaDueAt: "2027-03-10T01:00:00.000Z",
    pickupAt: "2027-03-08T18:00:00.000Z",
    rewashCount: 0,
    customerName: "Plant Operator",
    preferences: { fold: "hang_dry" },
    scheduledFor: "2027-03-08T18:00:00.000Z",
    ...partial,
  };
}

function harness(start: StationBag | null, opts: { enabled?: boolean; staff?: boolean } = {}) {
  let current = start;
  const events: string[] = [];
  const bins: StationBin[] = [{ code: "A1-01", label: "Aisle A · bin 01", capacity: 8, active: true, occupied: 0 }];
  const deps: StationDeps = {
    now: () => new Date("2027-03-09T18:00:00.000Z"),
    enabled: async () => opts.enabled !== false,
    caller: async () => opts.staff === false ? { id: "u1", isWashhq: false, isAdmin: false } : { id: "staff-1", isWashhq: true, isAdmin: false },
    findBagByTag: async (tag) => (current && current.tagId === tag ? current : null),
    listQueue: async () => (current ? [current] : []),
    listBins: async () => bins,
    saveState: async (next, event) => {
      current = next;
      events.push(`${event.fromStage ?? "new"}->${event.toStage}`);
    },
  };
  const post = (body: unknown) =>
    handleStation(new Request("https://station.test", { method: "POST", body: JSON.stringify(body) }), deps);
  return { post, events, current: () => current };
}

describe("washhq-station handler", () => {
  it("refuses a customer and a station that is off", async () => {
    const customer = harness(bag(), { staff: false });
    expect((await customer.post({ action: "queue" })).status).toBe(403);
    const off = harness(bag(), { enabled: false });
    const status = await off.post({ action: "status" });
    expect(await status.json()).toMatchObject({ ok: true, enabled: false });
    expect((await off.post({ action: "queue" })).status).toBe(403);
  });

  it("returns an empty live queue with no invented bags", async () => {
    const empty = harness(null);
    const res = await empty.post({ action: "queue" });
    expect(await res.json()).toMatchObject({ ok: true, bags: [], alerts: [], costCents: 0 });
  });

  it("records intake on the first scan and advances on the next", async () => {
    const station = harness(bag());
    const first = await station.post({ action: "scan", tagId: "RPL-7KQ4WMXR-B1" });
    expect(await first.json()).toMatchObject({ ok: true, bag: { stage: "intake", recorded: true } });
    const second = await station.post({ action: "scan", tagId: "rpl-7kq4wmxr-b1" });
    expect(await second.json()).toMatchObject({ ok: true, bag: { stage: "washing" } });
    expect(station.events).toEqual(["new->intake", "intake->washing"]);
  });

  it("requires a bin at QC and prints a real tag", async () => {
    const station = harness(bag({ recorded: true, stage: "qc_check", operatorId: "staff-1", washCostCents: 840 }));
    const blocked = await station.post({ action: "scan", tagId: "RPL-7KQ4WMXR-B1" });
    expect(blocked.status).toBe(409);
    const staged = await station.post({ action: "assign_bin", tagId: "RPL-7KQ4WMXR-B1", binCode: "A1-01" });
    expect(await staged.json()).toMatchObject({ ok: true, bag: { stage: "staged_bin", binCode: "A1-01" } });
    const tag = await station.post({ action: "tag", tagId: "RPL-7KQ4WMXR-B1" });
    const body = await tag.json() as { html: string };
    expect(body.html).toContain("RPL-7KQ4WMXR-B1");
    expect(body.html).toContain("Hang dry");
  });

  it("records a measured wash cost", async () => {
    const station = harness(bag({ recorded: true, stage: "washing", washCostCents: 840, operatorId: "staff-1" }));
    const res = await station.post({ action: "record_cost", tagId: "RPL-7KQ4WMXR-B1", cents: 900, note: "Metered dryer" });
    expect(await res.json()).toMatchObject({ ok: true, bag: { washCostCents: 900 } });
  });
});
