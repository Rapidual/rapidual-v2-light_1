import { describe, expect, it } from "vitest";
import { isPilotZip, PILOT_ZIPS } from "./pilot.ts";
import { SERVICE_AREA_ZIPS } from "./serviceArea.ts";

describe("PILOT_ZIPS", () => {
  it("lists the 21 residential pilot ZIPs once, sorted", () => {
    expect(PILOT_ZIPS).toHaveLength(21);
    expect(new Set(PILOT_ZIPS).size).toBe(21);
    expect([...PILOT_ZIPS]).toEqual([...PILOT_ZIPS].sort());
    for (const zip of PILOT_ZIPS) {
      expect(zip).toMatch(/^\d{5}$/);
      expect(isPilotZip(zip)).toBe(true);
    }
  });

  it("matches SERVICE_AREA_ZIPS and excludes PO-box ZIPs", () => {
    const fromCities = Object.values(SERVICE_AREA_ZIPS).flat();
    expect([...fromCities].sort()).toEqual([...PILOT_ZIPS]);
    expect(isPilotZip("92628")).toBe(false);
    expect(isPilotZip("92615")).toBe(false);
    expect(isPilotZip("92701")).toBe(false);
    expect(isPilotZip("90210")).toBe(false);
  });

  it("rejects neighbors that are not themselves pilot ZIPs", () => {
    const pilot = new Set(PILOT_ZIPS);
    for (const zip of PILOT_ZIPS) {
      const n = Number(zip);
      for (const neighbor of [n + 1, n - 1]) {
        const text = String(neighbor).padStart(5, "0");
        if (!pilot.has(text)) expect(isPilotZip(text)).toBe(false);
      }
    }
  });

  it("does not normalize; non-exact values are outside the pilot", () => {
    expect(isPilotZip("")).toBe(false);
    expect(isPilotZip(null)).toBe(false);
    expect(isPilotZip(undefined)).toBe(false);
    expect(isPilotZip(92660)).toBe(false);
    expect(isPilotZip("92660-1234")).toBe(false);
    expect(isPilotZip(" 92660")).toBe(false);
    expect(isPilotZip("92660 ")).toBe(false);
    expect(isPilotZip("9266")).toBe(false);
    expect(isPilotZip("926600")).toBe(false);
    expect(isPilotZip("9266O")).toBe(false);
  });
});
