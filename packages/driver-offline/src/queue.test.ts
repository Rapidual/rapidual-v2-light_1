import { describe, expect, it } from "vitest";
import { idempotencyKey } from "./idempotency";
import { OfflineQueue } from "./queue";
import { memoryStorage } from "./storage";
import type { Clock, DriverAction } from "./types";

const clock = (start = 1_700_000_000_000): Clock & { advance: (ms: number) => void } => {
  let now = start;
  return {
    now: () => now,
    iso: () => new Date(now).toISOString(),
    advance: (ms) => {
      now += ms;
    },
  };
};

const scan = (tag: string): DriverAction => ({ type: "bag_scan", stopId: "stop-1", tag });

describe("offline queue", () => {
  it("persists mutations and restores them after a restart", async () => {
    const storage = memoryStorage();
    const first = new OfflineQueue(storage, clock());
    await first.hydrate();
    await first.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "enroute" });
    await first.enqueue("drv-1", scan("RPL-AAA-B1"));
    await first.enqueue("drv-1", {
      type: "proof_photo",
      stopId: "stop-1",
      uri: "file:///tmp/pod.jpg",
      path: "drv-1/stop-1/pod.jpg",
      orderId: "ord-1",
      stage: "delivered",
    });
    await first.enqueue("drv-1", { type: "washhq_intake", tag: "RPL-AAA-B1" });
    await first.enqueue("drv-1", {
      type: "gps_breadcrumb",
      lat: 33.68,
      lng: -117.82,
      heading: 90,
      accuracyM: 8,
      observedAt: "2026-12-26T03:00:00.000Z",
      routeId: "route-1",
    });

    const second = new OfflineQueue(storage, clock());
    await second.hydrate();
    expect(second.pending("drv-1").map((item) => item.action.type)).toEqual([
      "stop_status",
      "bag_scan",
      "proof_photo",
      "washhq_intake",
      "gps_breadcrumb",
    ]);
  });

  it("uses deterministic idempotency keys and ignores a duplicate enqueue", async () => {
    const queue = new OfflineQueue(memoryStorage(), clock());
    await queue.hydrate();
    const action = scan("rpl-aaa-b1");
    const a = await queue.enqueue("drv-1", action);
    const b = await queue.enqueue("drv-1", { type: "bag_scan", stopId: "stop-1", tag: "RPL-AAA-B1" });
    expect(a.id).toBe(b.id);
    expect(a.id).toBe(idempotencyKey("drv-1", action));
    expect(queue.pending("drv-1")).toHaveLength(1);
  });

  it("replays crash-left in_flight items as pending", async () => {
    const storage = memoryStorage();
    const queue = new OfflineQueue(storage, clock());
    await queue.hydrate();
    const item = await queue.enqueue("drv-1", { type: "arrived", stopId: "stop-1", lat: 33.6, lng: -117.8, observedAt: "2026-12-26T03:00:00.000Z", source: "tap" });
    await queue.markInFlight(item.id);
    const recovered = new OfflineQueue(storage, clock());
    await recovered.hydrate();
    expect(recovered.pending("drv-1")[0]?.status).toBe("pending");
    expect(recovered.pending("drv-1")[0]?.id).toBe(item.id);
  });

  it("keeps actions in enqueue order", async () => {
    const queue = new OfflineQueue(memoryStorage(), clock());
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "s", to: "enroute" });
    await queue.enqueue("drv-1", scan("A"));
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "s", to: "completed" });
    expect(queue.pending("drv-1").map((item) => item.seq)).toEqual([1, 2, 3]);
  });
});
