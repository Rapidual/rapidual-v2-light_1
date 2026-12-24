import { describe, expect, it } from "vitest";
import { isInServiceArea, serviceAreaCity } from "./serviceArea.ts";
import { normalizeZip } from "./zip.ts";

describe("service area", () => {
  it("accepts the pilot ZIPs and rejects the excluded PO-box ZIPs", () => {
    expect(isInServiceArea("92618")).toBe(true);
    expect(serviceAreaCity("92660")).toBe("Newport Beach");
    expect(isInServiceArea("92618-1234")).toBe(true);
    expect(normalizeZip(" 92618-1234 ")).toBe("92618");
    expect(isInServiceArea("92701")).toBe(false);
    expect(isInServiceArea("92628")).toBe(false);
    expect(isInServiceArea("92615")).toBe(false);
  });
});
