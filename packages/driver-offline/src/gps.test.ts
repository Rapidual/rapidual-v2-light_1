import { describe, expect, it } from "vitest";
import { BreadcrumbBuffer, cadenceFor, classifyMotion } from "./gps";

describe("battery-smart GPS", () => {
  it("uses a tight cadence while en route and a slow one when parked", () => {
    expect(classifyMotion({ speedMps: 12, nearStop: false, parkedForMs: 0 })).toBe("enroute");
    expect(classifyMotion({ speedMps: 0, nearStop: true, parkedForMs: 0 })).toBe("at_stop");
    expect(classifyMotion({ speedMps: 0.1, nearStop: false, parkedForMs: 60_000 })).toBe("parked");
    const driving = cadenceFor("enroute", true);
    const parked = cadenceFor("parked", true);
    expect(driving.timeInterval).toBeLessThan(parked.timeInterval);
    expect(driving.accuracy).toBe("high");
    expect(parked.accuracy).toBe("low");
  });

  it("keeps recording locally while offline and does not upload", () => {
    expect(cadenceFor("enroute", false).upload).toBe(false);
    const buffer = new BreadcrumbBuffer(3);
    buffer.add({ lat: 1, lng: 2, heading: null, accuracyM: 5, speedMps: 3, observedAt: "t1" });
    buffer.add({ lat: 1.1, lng: 2, heading: null, accuracyM: 5, speedMps: 3, observedAt: "t2" });
    buffer.add({ lat: 1.2, lng: 2, heading: null, accuracyM: 5, speedMps: 3, observedAt: "t3" });
    buffer.add({ lat: 1.3, lng: 2, heading: null, accuracyM: 5, speedMps: 3, observedAt: "t4" });
    expect(buffer.size()).toBe(3);
    expect(buffer.latest()?.observedAt).toBe("t4");
    expect(buffer.drain()).toHaveLength(3);
    expect(buffer.size()).toBe(0);
  });
});
