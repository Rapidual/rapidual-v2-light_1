import { describe, expect, it } from "vitest";
import { bagTagPrintHtml, bagTagQrPayload, bagTagSvg } from "./bagTag.ts";
import { careFlagLabels, careFlagsFromPreferences, customerInitials, orderShortCode } from "./care.ts";
import { qrMatrix } from "./qr.ts";
import { dueBackAt, pacificInstant } from "./sla.ts";

const tag = {
  bagId: "11111111-1111-4111-8111-111111111111",
  tagId: "RPL-7KQ4WMXR-B2",
  orderShortCode: "9F3A",
  customerInitials: "TP",
  seq: 2,
  bagCount: 3,
  careFlags: { hangDry: true, separateDelicates: true, detergent: "scent_free" },
  dueBackAt: dueBackAt(pacificInstant("2027-03-08", 10, 0)).toISOString(),
};

describe("QR bag tags", () => {
  it("encodes the bag tag id and prints plant fields", () => {
    expect(bagTagQrPayload(tag.tagId)).toBe("RPL-7KQ4WMXR-B2");
    const svg = bagTagSvg(tag);
    expect(svg).toContain("<svg");
    expect(svg).toContain("RPL-7KQ4WMXR-B2");
    const html = bagTagPrintHtml(tag);
    expect(html).toContain("4in 6in");
    expect(html).toContain("RPL-7KQ4WMXR-B2");
    expect(html).toContain("9F3A");
    expect(html).toContain("TP");
    expect(html).toContain("2 of 3");
    expect(html).toContain("Hang dry");
    expect(html).toContain("Delicates");
    expect(html).toContain("scent free");
    expect(html).toContain("Due back");
    expect(html).not.toMatch(/jane doe|sample customer/i);
  });

  it("builds a square QR with finder patterns", () => {
    const matrix = qrMatrix(tag.tagId);
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
    expect(matrix[0]![0]).toBe(true);
    expect(matrix[0]![6]).toBe(true);
    expect(matrix[6]![0]).toBe(true);
    expect(matrix[3]![3]).toBe(true);
  });

  it("reads initials, short codes, and care flags from real order fields", () => {
    expect(customerInitials("Thomas Peters")).toBe("TP");
    expect(customerInitials("")).toBe("—");
    expect(orderShortCode("aaaaaaaa-bbbb-4ccc-8ddd-eeeeffff9f3a")).toBe("9F3A");
    const flags = careFlagsFromPreferences({
      detergent: "hypoallergenic",
      fold: "hang_dry",
      waterTemp: "warm",
      starchShirts: true,
      separateDelicates: true,
    });
    expect(careFlagLabels(flags)).toEqual(expect.arrayContaining(["Hang dry", "Delicates", "Starch"]));
  });
});
