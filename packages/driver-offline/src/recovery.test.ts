import { describe, expect, it } from "vitest";
import { ConnectivityMonitor } from "./connectivity";
import { OfflineQueue } from "./queue";
import { memoryStorage } from "./storage";
import { SyncEngine } from "./sync";
import type { ActionTransport } from "./types";

describe("reconnect and crash recovery", () => {
  it("hydrates a crashed queue and syncs once the app is back online", async () => {
    const storage = memoryStorage();
    const first = new OfflineQueue(storage);
    await first.hydrate();
    const item = await first.enqueue("drv-1", { type: "washhq_intake", tag: "RPL-AAA-B1" });
    await first.markInFlight(item.id);

    const recovered = new OfflineQueue(storage);
    await recovered.hydrate();
    expect(recovered.pending("drv-1")[0]?.status).toBe("pending");

    const sent: string[] = [];
    const transport: ActionTransport = {
      async inspect() {
        return { bag: { tag: "RPL-AAA-B1", custody: "picked_up", orderId: "o1" } };
      },
      async apply(_userId, action) {
        if (action.type === "washhq_intake") sent.push(action.tag);
        return { result: "sent" };
      },
    };
    const connectivity = new ConnectivityMonitor("offline");
    const engine = new SyncEngine({
      queue: recovered,
      transport,
      connectivity,
      userId: () => "drv-1",
    });
    engine.start();
    await engine.flush();
    expect(sent).toEqual([]);
    connectivity.set("online");
    await engine.flush();
    expect(sent).toEqual(["RPL-AAA-B1"]);
    expect(recovered.pending("drv-1")).toHaveLength(0);
    engine.stop();
  });
});
