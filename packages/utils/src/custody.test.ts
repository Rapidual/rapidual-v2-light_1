import { describe, expect, it } from "vitest";
import type { BagCustody } from "@rapidual/shared";
import {
  applyAdvanceMatching,
  applyAssign,
  applyBagMove,
  applyComplete,
  applyException,
  applyScan,
  bagTagId,
  canChangeRoleFlags,
  canSeeLaundryOrder,
  canSeeRetailOrder,
  canTransitionBag,
  orderStageFromWorld,
  stageForBags,
  type Actor,
  type DispatchWorld,
  type StopRow,
} from "./custody";

const customer: Actor = { userId: "cust", isDriver: false, isWashhq: false, isAdmin: false };
const driver: Actor = { userId: "drv", isDriver: true, isWashhq: false, isAdmin: false };
const otherDriver: Actor = { userId: "other", isDriver: true, isWashhq: false, isAdmin: false };
const washhq: Actor = { userId: "plant", isDriver: false, isWashhq: true, isAdmin: false };
const admin: Actor = { userId: "ops", isDriver: false, isWashhq: false, isAdmin: true };

function stop(partial: Partial<StopRow> & Pick<StopRow, "id" | "kind">): StopRow {
  return {
    serviceDate: "2026-12-09",
    seq: 1,
    status: "pending",
    assignedDriverId: driver.userId,
    orderId: "order-1",
    retailOrderId: null,
    customerName: "Alex",
    address: "1 Main",
    lat: 33.74,
    lng: -117.86,
    exception: null,
    scannedTags: [],
    ...partial,
  };
}

function world(extra?: Partial<DispatchWorld>): DispatchWorld {
  return {
    stops: [
      stop({ id: "pu", kind: "laundry_pickup", seq: 1 }),
      stop({ id: "ret", kind: "laundry_return", seq: 2, status: "pending" }),
    ],
    bags: [
      { id: "b1", orderId: "order-1", tagId: "RPL-ORDER1AA-B1", seq: 1, custody: "tagged" },
      { id: "b2", orderId: "order-1", tagId: "RPL-ORDER1AA-B2", seq: 2, custody: "tagged" },
    ],
    ...extra,
  };
}

describe("bag tag ids", () => {
  it("matches the SQL tag format", () => {
    expect(bagTagId("a1b2c3d4-e5f6-7890-abcd-ef1234567890", 1)).toBe("RPL-A1B2C3D4-B1");
    expect(bagTagId("a1b2c3d4-e5f6-7890-abcd-ef1234567890", 12)).toBe("RPL-A1B2C3D4-B12");
  });
});

describe("bag custody transitions", () => {
  const steps: BagCustody[] = [
    "tagged",
    "picked_up",
    "at_washhq",
    "counted",
    "washing",
    "ready",
    "out_for_delivery",
    "delivered",
  ];

  it("allows one step at a time and rejects skips", () => {
    expect(canTransitionBag({
      from: "tagged", to: "washing", actor: admin, assignedPickup: true, assignedReturn: true,
    }).ok).toBe(false);
    expect(canTransitionBag({
      from: "delivered", to: "ready", actor: admin, assignedPickup: true, assignedReturn: true,
    }).ok).toBe(false);
    for (let i = 0; i < steps.length - 1; i++) {
      const from = steps[i]!;
      const to = steps[i + 1]!;
      expect(canTransitionBag({
        from, to, actor: admin, assignedPickup: true, assignedReturn: true,
      }).ok).toBe(true);
    }
  });

  it("lets the assigned pickup driver scan out, and nobody else", () => {
    const base = { from: "tagged" as const, to: "picked_up" as const, assignedReturn: false };
    expect(canTransitionBag({ ...base, actor: driver, assignedPickup: true }).ok).toBe(true);
    expect(canTransitionBag({ ...base, actor: driver, assignedPickup: false }).ok).toBe(false);
    expect(canTransitionBag({ ...base, actor: washhq, assignedPickup: true }).ok).toBe(false);
    expect(canTransitionBag({ ...base, actor: customer, assignedPickup: true }).ok).toBe(false);
  });

  it("lets WashHQ run the plant and blocks drivers from those stages", () => {
    expect(canTransitionBag({
      from: "picked_up", to: "at_washhq", actor: washhq, assignedPickup: false, assignedReturn: false,
    }).ok).toBe(true);
    expect(canTransitionBag({
      from: "washing", to: "ready", actor: washhq, assignedPickup: false, assignedReturn: false,
    }).ok).toBe(true);
    expect(canTransitionBag({
      from: "at_washhq", to: "counted", actor: driver, assignedPickup: true, assignedReturn: true,
    }).ok).toBe(false);
    expect(canTransitionBag({
      from: "ready", to: "out_for_delivery", actor: washhq, assignedPickup: false, assignedReturn: false,
    }).ok).toBe(false);
  });

  it("lets only the assigned return driver take a bag out and deliver it", () => {
    expect(canTransitionBag({
      from: "ready", to: "out_for_delivery", actor: driver, assignedPickup: false, assignedReturn: true,
    }).ok).toBe(true);
    expect(canTransitionBag({
      from: "out_for_delivery", to: "delivered", actor: otherDriver, assignedPickup: true, assignedReturn: false,
    }).ok).toBe(false);
  });
});

describe("customer timeline", () => {
  it("follows the slowest bag", () => {
    expect(stageForBags(["washing", "picked_up"])).toBe("picked_up");
    expect(stageForBags([])).toBe("scheduled");
  });

  it("keeps a counted bag on At WashHQ and a ready bag on quality check", () => {
    expect(stageForBags(["counted"])).toBe("at_washhq");
    expect(stageForBags(["ready"])).toBe("quality_check");
    expect(stageForBags(["out_for_delivery"])).toBe("driver_enroute_delivery");
  });

  it("shows the driver en route only while the slowest bag has not moved yet", () => {
    expect(stageForBags(["tagged"], { pickupEnroute: true })).toBe("driver_enroute_pickup");
    expect(stageForBags(["picked_up", "tagged"], { pickupEnroute: true })).toBe("driver_enroute_pickup");
    expect(stageForBags(["picked_up"], { pickupEnroute: true })).toBe("picked_up");
    expect(stageForBags(["ready"], { returnEnroute: true })).toBe("driver_enroute_delivery");
  });
});

describe("visibility", () => {
  const order = { userId: "cust", assignedDriverIds: ["drv"] };

  it("hides other customers' laundry from a driver who is not assigned", () => {
    expect(canSeeLaundryOrder(customer, order)).toBe(true);
    expect(canSeeLaundryOrder(driver, order)).toBe(true);
    expect(canSeeLaundryOrder(otherDriver, order)).toBe(false);
    expect(canSeeLaundryOrder(washhq, order)).toBe(true);
    expect(canSeeLaundryOrder(admin, order)).toBe(true);
    expect(canSeeLaundryOrder(customer, { userId: "someone-else", assignedDriverIds: [] })).toBe(false);
  });

  it("keeps retail orders off the WashHQ desk", () => {
    expect(canSeeRetailOrder(washhq, order)).toBe(false);
    expect(canSeeRetailOrder(driver, order)).toBe(true);
    expect(canSeeRetailOrder(otherDriver, order)).toBe(false);
    expect(canSeeRetailOrder(customer, order)).toBe(true);
    expect(canSeeRetailOrder(admin, order)).toBe(true);
  });

  it("does not let a customer or driver grant themselves a role", () => {
    expect(canChangeRoleFlags(customer)).toBe(false);
    expect(canChangeRoleFlags(driver)).toBe(false);
    expect(canChangeRoleFlags(washhq)).toBe(false);
    expect(canChangeRoleFlags(admin)).toBe(true);
  });
});

describe("stop actions", () => {
  it("scans every bag before pickup can be completed", () => {
    const start = world();
    const one = applyScan(start, "pu", "RPL-ORDER1AA-B1", driver);
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.world.bags.find((b) => b.seq === 1)?.custody).toBe("picked_up");
    expect(orderStageFromWorld(one.world, "order-1")).toBe("driver_enroute_pickup");
    const early = applyComplete(one.world, "pu", driver);
    expect(early.ok).toBe(false);

    const both = applyScan(one.world, "pu", "rpl-order1aa-b2", driver);
    expect(both.ok).toBe(true);
    if (!both.ok) return;
    const done = applyComplete(both.world, "pu", driver);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.world.stops.find((s) => s.id === "pu")?.status).toBe("completed");
    expect(orderStageFromWorld(done.world, "order-1")).toBe("picked_up");
  });

  it("rejects a bag from another order and a driver who is not assigned", () => {
    const start = world();
    expect(applyScan(start, "pu", "RPL-NOPE-B1", driver).ok).toBe(false);
    expect(applyScan(start, "pu", "RPL-ORDER1AA-B1", otherDriver).ok).toBe(false);
    const moved = applyScan(start, "pu", "RPL-ORDER1AA-B1", driver);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(applyScan(moved.world, "pu", "RPL-ORDER1AA-B1", otherDriver).ok).toBe(false);
  });

  it("records an exception without advancing bags, and will not scan afterward", () => {
    const start = world();
    const flagged = applyException(start, "pu", "wrong_bag_count", "Customer left 1 bag", driver);
    expect(flagged.ok).toBe(true);
    if (!flagged.ok) return;
    expect(flagged.world.bags.every((b) => b.custody === "tagged")).toBe(true);
    expect(flagged.world.stops.find((s) => s.id === "pu")?.exception).toBe("wrong_bag_count");
    expect(applyScan(flagged.world, "pu", "RPL-ORDER1AA-B1", driver).ok).toBe(false);
    expect(applyException(flagged.world, "pu", "no_show", undefined, driver).ok).toBe(false);
    expect(applyComplete(flagged.world, "pu", driver).ok).toBe(false);
  });

  it("delivers return bags only after they were scanned out", () => {
    const ready = world({
      bags: [
        { id: "b1", orderId: "order-1", tagId: "RPL-ORDER1AA-B1", seq: 1, custody: "ready" },
        { id: "b2", orderId: "order-1", tagId: "RPL-ORDER1AA-B2", seq: 2, custody: "ready" },
      ],
    });
    expect(applyComplete(ready, "ret", driver).ok).toBe(false);
    const first = applyScan(ready, "ret", "RPL-ORDER1AA-B1", driver);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.world.bags.find((b) => b.seq === 1)?.custody).toBe("out_for_delivery");
    const second = applyScan(first.world, "ret", "RPL-ORDER1AA-B2", driver);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const done = applyComplete(second.world, "ret", driver);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.world.bags.every((b) => b.custody === "delivered")).toBe(true);
    expect(orderStageFromWorld(done.world, "order-1")).toBe("delivered");
  });

  it("blocks a retail drop-off until the store pickup is finished", () => {
    const retail = world({
      stops: [
        stop({
          id: "store",
          kind: "retail_store_pickup",
          orderId: null,
          retailOrderId: "cart-1",
          seq: 1,
        }),
        stop({
          id: "drop",
          kind: "retail_dropoff",
          orderId: null,
          retailOrderId: "cart-1",
          seq: 2,
        }),
      ],
      bags: [],
    });
    expect(applyComplete(retail, "drop", driver).ok).toBe(false);
    const picked = applyComplete(retail, "store", driver);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(applyComplete(picked.world, "drop", driver).ok).toBe(true);
  });

  it("lets an admin assign a stop and refuses a driver", () => {
    const open = world({
      stops: [stop({ id: "pu", kind: "laundry_pickup", assignedDriverId: null })],
    });
    expect(applyAssign(open, "pu", "drv", "2026-12-09", driver).ok).toBe(false);
    const assigned = applyAssign(open, "pu", "drv", "2026-12-09", admin);
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    expect(assigned.world.stops[0]?.assignedDriverId).toBe("drv");
    expect(assigned.world.stops[0]?.seq).toBe(1);
    expect(canSeeLaundryOrder(driver, { userId: "cust", assignedDriverIds: ["drv"] })).toBe(true);
  });
});

describe("WashHQ plant", () => {
  it("walks picked-up bags to ready and refuses a customer", () => {
    let state = world({
      bags: [
        { id: "b1", orderId: "order-1", tagId: "RPL-ORDER1AA-B1", seq: 1, custody: "picked_up" },
        { id: "b2", orderId: "order-1", tagId: "RPL-ORDER1AA-B2", seq: 2, custody: "picked_up" },
      ],
    });
    for (const to of ["at_washhq", "counted", "washing", "ready"] as const) {
      const refused = applyAdvanceMatching(state, "order-1", to, customer);
      expect(refused.ok).toBe(false);
      const moved = applyAdvanceMatching(state, "order-1", to, washhq);
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;
      state = moved.world;
    }
    expect(state.bags.every((b) => b.custody === "ready")).toBe(true);
    expect(orderStageFromWorld(state, "order-1")).toBe("quality_check");
    expect(applyBagMove(state, "RPL-ORDER1AA-B1", "out_for_delivery", washhq).ok).toBe(false);
  });
});
