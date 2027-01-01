import { describe, expect, it } from "vitest";
import { isInServiceArea } from "@rapidual/shared";
import { normalizeZip } from "./zip.ts";

describe("normalizeZip", () => {
  it("keeps a 5-digit ZIP and strips ZIP+4 and surrounding space", () => {
    expect(normalizeZip("92660-1234")).toBe("92660");
    expect(normalizeZip(" 92660 ")).toBe("92660");
    expect(normalizeZip("92660\n")).toBe("92660");
    expect(normalizeZip(92660)).toBe("92660");
  });

  it("rejects values that are not a ZIP", () => {
    expect(normalizeZip("9266")).toBeNull();
    expect(normalizeZip("9266O")).toBeNull();
    expect(normalizeZip("926600")).toBeNull();
    expect(normalizeZip("")).toBeNull();
    expect(normalizeZip(null)).toBeNull();
    expect(normalizeZip(undefined)).toBeNull();
    expect(normalizeZip(9266)).toBeNull();
  });

  it("feeds the service-area check", () => {
    expect(isInServiceArea("92618-0001")).toBe(true);
    expect(isInServiceArea(" 92701 ")).toBe(false);
  });
});
