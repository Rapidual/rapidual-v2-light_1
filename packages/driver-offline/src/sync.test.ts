import { describe, expect, it } from "vitest";
import { ConnectivityMonitor } from "./connectivity";
import { OfflineQueue } from "./queue";
import { memoryStorage } from "./storage";
import { SyncEngine } from "./sync";
import type { ActionTransport, ApplyResult, Clock, DriverAction, ServerSnapshot } from "./types";

const clock = (): Clock & { advance: (ms: number) => void } => {
  let now = 1_700_000_000_000;
  return {
    now: () => now,
    iso: () => new Date(now).toISOString(),
    advance: (ms) => {
      now += ms;
    },
  };
};

function harness(transport: ActionTransport, online = true) {
  const time = clock();
  const queue = new OfflineQueue(memoryStorage(), time);
  const connectivity = new ConnectivityMonitor(online ? "online" : "offline");
  const engine = new SyncEngine({
    queue,
    transport,
    connectivity,
    clock: time,
    userId: () => "drv-1",
  });
  return { queue, connectivity, engine, time };
}

const liveStop = (status: "pending" | "enroute" | "completed" = "pending"): ServerSnapshot => ({
  stop: { id: "stop-1", status, assignedDriverId: "drv-1" },
});

describe("sync engine", () => {
  it("replays queued actions in order with the same idempotency keys", async () => {
    const seen: string[] = [];
    const transport: ActionTransport = {
      async inspect() {
        return liveStop("enroute");
      },
      async apply(_userId, action) {
        seen.push(action.type === "bag_scan" ? action.tag : action.type);
        return { result: "sent" };
      },
    };
    const { queue, engine } = harness(transport);
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "bag_scan", stopId: "stop-1", tag: "A" });
    await queue.enqueue("drv-1", { type: "bag_scan", stopId: "stop-1", tag: "B" });
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "completed" });
    await engine.flush();
    expect(seen).toEqual(["A", "B", "stop_status"]);
    expect(queue.pending("drv-1")).toHaveLength(0);
  });

  it("does not send while offline, then flushes when signal returns", async () => {
    let sends = 0;
    const transport: ActionTransport = {
      async inspect() {
        return liveStop();
      },
      async apply() {
        sends += 1;
        return { result: "sent" };
      },
    };
    const { queue, connectivity, engine } = harness(transport, false);
    await queue.hydrate();
    engine.start();
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "enroute" });
    await engine.flush();
    expect(sends).toBe(0);
    expect(queue.pending("drv-1")).toHaveLength(1);
    connectivity.set("online");
    await engine.flush();
    expect(sends).toBe(1);
    expect(queue.pending("drv-1")).toHaveLength(0);
    engine.stop();
  });

  it("backs off on retry and keeps later actions behind the failed one", async () => {
    const applied: DriverAction[] = [];
    let failOnce = true;
    const transport: ActionTransport = {
      async inspect() {
        return liveStop();
      },
      async apply(_userId, action) {
        if (failOnce) {
          failOnce = false;
          return { result: "retry", busy: true };
        }
        applied.push(action);
        return { result: "sent" };
      },
    };
    const { queue, engine, time } = harness(transport);
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "enroute" });
    await queue.enqueue("drv-1", { type: "bag_scan", stopId: "stop-1", tag: "A" });
    await engine.flush();
    expect(applied).toEqual([]);
    expect(queue.pending("drv-1")).toHaveLength(2);
    expect(queue.pending("drv-1")[0]?.tries).toBe(1);
    expect(queue.nextReady("drv-1", time.now())).toBeNull();
    await queue.forceRetry("drv-1");
    await engine.flush();
    expect(applied.map((action) => action.type)).toEqual(["stop_status", "bag_scan"]);
  });

  it("treats a duplicate server write as already done", async () => {
    const transport: ActionTransport = {
      async inspect() {
        return liveStop("completed");
      },
      async apply() {
        throw new Error("must not overwrite a completed stop");
      },
    };
    const { queue, engine } = harness(transport);
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "completed" });
    await engine.flush();
    expect(queue.pending("drv-1")).toHaveLength(0);
    expect(queue.conflicts("drv-1")).toHaveLength(0);
  });

  it("surfaces a reassignment and drops later work for that stop", async () => {
    const transport: ActionTransport = {
      async inspect(_userId, action) {
        if (action.type === "gps_breadcrumb") return {};
        return { stop: { id: "stop-1", status: "pending", assignedDriverId: "drv-other" } };
      },
      async apply() {
        return { result: "sent" } satisfies ApplyResult;
      },
    };
    const { queue, engine } = harness(transport);
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "stop_status", stopId: "stop-1", to: "enroute" });
    await queue.enqueue("drv-1", { type: "bag_scan", stopId: "stop-1", tag: "A" });
    await queue.enqueue("drv-1", {
      type: "gps_breadcrumb",
      lat: 33.6,
      lng: -117.8,
      heading: null,
      accuracyM: null,
      observedAt: "2026-12-26T03:00:00.000Z",
      routeId: null,
    });
    await engine.flush();
    expect(queue.conflicts("drv-1")[0]?.kind).toBe("reassigned");
    expect(queue.pending("drv-1")).toHaveLength(0);
  });

  it("force-retry sends after a previous failure", async () => {
    let attempts = 0;
    const transport: ActionTransport = {
      async inspect() {
        return liveStop();
      },
      async apply() {
        attempts += 1;
        return attempts === 1 ? { result: "retry" } : { result: "sent" };
      },
    };
    const { queue, engine } = harness(transport);
    await queue.hydrate();
    await queue.enqueue("drv-1", { type: "arrived", stopId: "stop-1", lat: 1, lng: 2, observedAt: "2026-12-26T03:00:00.000Z", source: "tap" });
    await engine.flush();
    expect(queue.pending("drv-1")).toHaveLength(1);
    await engine.forceRetry();
    expect(queue.pending("drv-1")).toHaveLength(0);
  });
});
