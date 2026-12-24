import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { driverChannel, parseDriverChannel } from "./index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("driverChannel", () => {
  it("keeps the route:{routeId} topic stable", () => {
    expect(driverChannel("r1")).toBe("route:r1");
    expect(driverChannel("oc-santaana-central")).toBe("route:oc-santaana-central");
    expect(parseDriverChannel("route:r1")).toBe("r1");
    expect(parseDriverChannel("route:oc-santaana-central")).toBe("oc-santaana-central");
  });

  it("rejects empty, extra-segment, and wildcard topics", () => {
    expect(parseDriverChannel("route:")).toBeNull();
    expect(parseDriverChannel("route:a:b")).toBeNull();
    expect(parseDriverChannel("route:%")).toBeNull();
    expect(parseDriverChannel("route:r1 ")).toBeNull();
    expect(parseDriverChannel("other:r1")).toBeNull();
  });
});

describe("private route channel call sites", () => {
  it("sets private: true where the driver publishes and the customer subscribes", () => {
    const files = [
      "apps/consumer/src/staff/lib/broadcast.ts",
      "apps/consumer/src/staff/lib/location.ts",
      "apps/consumer/src/hooks/useTrackedOrder.ts",
      "apps/consumer/src/hooks/useBagTags.ts",
      "apps/consumer/src/lib/orderChannel.ts",
    ];
    for (const file of files) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).toMatch(/private:\s*true/);
      expect(source, file).toMatch(/authorizeRealtime\(/);
    }
    const location = readFileSync(path.join(root, "apps/consumer/src/staff/lib/location.ts"), "utf8");
    expect(location).toMatch(/CHANNEL_ERROR/);
    expect(location).toMatch(/TIMED_OUT/);
    const broadcast = readFileSync(path.join(root, "apps/consumer/src/staff/lib/broadcast.ts"), "utf8");
    expect(broadcast).toMatch(/subscribedRef\.current\.has\(ch\)/);
  });
});
