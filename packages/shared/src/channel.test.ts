import { describe, expect, it } from "vitest";
import { driverChannel, parseDriverChannel } from "./index";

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
