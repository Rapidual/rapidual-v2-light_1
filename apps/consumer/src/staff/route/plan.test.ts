import { describe, expect, it } from "vitest";
import type { ManifestStop, StopKind } from "@rapidual/shared";
import { arrange, etaLabel, readAnswer, readSaved, reordered, timesHold, type DrivePlan, type PlannedKind } from "./plan.ts";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const stop = (n: number, kind: StopKind, over: Partial<ManifestStop> = {}): ManifestStop => ({
  id: id(n), seq: n, kind, customerName: `Person ${n}`, address: `${n} Main St`, lat: 33.6, lng: -117.9, status: "upcoming", stopStatus: "pending", orderId: `order-${n}`, ...over,
});
const plan = (...stops: [number | null, PlannedKind, number][]): DrivePlan => ({
  date: "2026-12-28", at: "2026-12-28T17:00:00.000Z", stops: stops.map(([n, kind, etaMin]) => ({ id: n === null ? null : id(n), kind, etaMin, lateMin: 0 })),
});
const order = (rows: ReturnType<typeof arrange>) => rows.map((r) => (r.type === "washhq" ? "washhq" : Number(r.key.slice(-1))));

describe("reading a plan", () => {
  const engine = (sequence: unknown) => readAnswer({ contract: "routing.v1", plan: { sequence } }, "2026-12-28");
  it("reads the engine's answer in its order", () => {
    expect(engine([{ id: "__depot__", kind: "depot_unload", seq: 2, etaMin: 620 }, { id: id(1), kind: "laundry_pickup", seq: 1, etaMin: 545.5, lateMin: 3 }])?.stops)
      .toEqual([{ id: id(1), kind: "laundry_pickup", etaMin: 545.5, lateMin: 3 }, { id: null, kind: "depot_unload", etaMin: 620, lateMin: 0 }]);
  });
  it("refuses the whole thing when any part can't be read", () => {
    for (const bad of [null, "x", [], [{ id: id(1), kind: "teleport", seq: 1, etaMin: 1 }], [{ id: id(1), kind: "laundry_pickup", seq: 1, etaMin: null }], [7]]) expect(engine(bad)).toBeNull();
    expect(readAnswer({ error: "admin or own driver only" }, "2026-12-28")).toBeNull();
  });
  it("is off unless the server clearly says on", () => {
    for (const bad of [null, [], {}, { enabled: "yes" }, { enabled: false, offers: true, plan: {} }]) expect(readSaved(bad, "2026-12-28")).toEqual({ enabled: false, offers: false, plan: null });
    expect(readSaved({ enabled: true, plan: null }, "2026-12-28")).toEqual({ enabled: true, offers: false, plan: null });
    const row = { id: id(1), kind: "laundry_pickup", seq: 1, eta_min: "545", late_min: 0 };
    expect(readSaved({ enabled: true, offers: true, plan: { computed_at: "2026-12-28T17:00:00Z", stops: [row] } }, "2026-12-28").plan?.stops[0]?.etaMin).toBe(545);
  });
});

describe("the order of the day", () => {
  const shop = { orderId: "shop" };
  it("follows the plan, and drops what's done", () => {
    const stops = [stop(1, "laundry_pickup", { status: "done", stopStatus: "completed" }), stop(2, "laundry_return"), stop(3, "laundry_return")];
    expect(order(arrange(stops, plan([1, "laundry_pickup", 540], [3, "laundry_return", 560], [2, "laundry_return", 580]), 0))).toEqual([3, 2]);
  });
  it("keeps the stop under way first, whatever the plan says", () => {
    const stops = [stop(1, "laundry_return"), stop(2, "laundry_return", { stopStatus: "enroute" })];
    expect(order(arrange(stops, plan([1, "laundry_return", 540], [2, "laundry_return", 560]), 0))).toEqual([2, 1]);
  });
  it("puts a stop the plan has never heard of last, with no time", () => {
    const rows = arrange([stop(4, "laundry_return"), stop(1, "laundry_return")], plan([1, "laundry_return", 540]), 0);
    expect(order(rows)).toEqual([1, 4]);
    expect(rows[1]?.planned).toBeNull();
  });
  it("never puts a drop before its store", () => {
    const stops = [stop(1, "retail_dropoff", shop), stop(2, "retail_store_pickup", shop), stop(3, "retail_store_pickup", shop), stop(4, "laundry_return")];
    expect(order(arrange(stops, null, 0))).toEqual([2, 3, 1, 4]);
    expect(order(arrange(stops, plan([1, "retail_dropoff", 540], [2, "retail_store_pickup", 550]), 0))).toEqual([2, 3, 1, 4]);
  });
  it("shows WashHQ only while there's laundry to drop there", () => {
    const p = plan([1, "laundry_pickup", 540], [null, "depot_unload", 560], [2, "laundry_return", 580]);
    expect(order(arrange([stop(1, "laundry_pickup"), stop(2, "laundry_return")], p, 0))).toEqual([1, "washhq", 2]);
    const picked = stop(1, "laundry_pickup", { status: "done", stopStatus: "completed" });
    expect(order(arrange([picked, stop(2, "laundry_return")], p, 3))).toEqual(["washhq", 2]);
    expect(order(arrange([picked, stop(2, "laundry_return")], p, 0))).toEqual([2]);
  });
  it("still ends at WashHQ with no plan at all", () => {
    expect(order(arrange([stop(1, "laundry_pickup")], null, 0))).toEqual([1, "washhq"]);
    expect(order(arrange([], null, 2))).toEqual(["washhq"]);
    expect(order(arrange([], null, 0))).toEqual([]);
  });
});

describe("times", () => {
  const stops = [stop(1, "laundry_return"), stop(2, "laundry_return")];
  const p = plan([1, "laundry_return", 600], [2, "laundry_return", 630]);
  it("show only while they can still be true", () => {
    const rows = arrange(stops, p, 0);
    expect(timesHold(p, rows, "2026-12-28", 605)).toBe(true);
    expect(timesHold(p, rows, "2026-12-28", 611)).toBe(false);
    expect(timesHold(p, rows, "2026-12-29", 500)).toBe(false);
    expect(timesHold(null, arrange(stops, null, 0), "2026-12-28", 500)).toBe(false);
  });
  it("go by the next stop once they're at one", () => {
    const rows = arrange([{ ...stops[0]!, stopStatus: "enroute" }, stops[1]!], p, 0);
    expect(timesHold(p, rows, "2026-12-28", 625)).toBe(true);
    expect(timesHold(p, rows, "2026-12-28", 641)).toBe(false);
  });
  it("read as a clock", () => {
    expect([0, 545, 719.6, 720, 1079].map(etaLabel)).toEqual(["12:00 AM", "9:05 AM", "12:00 PM", "12:00 PM", "5:59 PM"]);
  });
});

it("a new or finished stop isn't a new order", () => {
  expect(reordered(["a", "b", "c"], ["b", "c"])).toBe(false);
  expect(reordered(["a", "b"], ["a", "x", "b"])).toBe(false);
  expect(reordered(["a", "b", "c"], ["a", "c", "b"])).toBe(true);
  expect(reordered([], ["a"])).toBe(false);
});
