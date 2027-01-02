import { describe, expect, it } from "vitest";
import { readScannerSubmit } from "./scan.ts";

describe("scanner wedge", () => {
  it("accepts a typed or scanned bag tag", () => {
    expect(readScannerSubmit("RPL-7KQ4WMXR-B1")).toEqual({ ok: true, tagId: "RPL-7KQ4WMXR-B1" });
    expect(readScannerSubmit(" rpl-7kq4wmxr-b2 \n")).toEqual({ ok: true, tagId: "RPL-7KQ4WMXR-B2" });
    expect(readScannerSubmit("rpd 4k7q-9m\n")).toEqual({ ok: true, tagId: "RPD4K7Q9M" });
  });

  it("refuses an empty or foreign code", () => {
    expect(readScannerSubmit("").ok).toBe(false);
    expect(readScannerSubmit("SKU-123").ok).toBe(false);
  });
});
