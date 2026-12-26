import { describe, expect, it } from "vitest";
import { inquiryMailto, validateInquiry } from "./inquiry";

describe("retailer inquiry validation", () => {
  it("accepts a complete pilot inquiry", () => {
    const result = validateInquiry({
      storeName: "Harbor Goods",
      contactName: "Alex Rivera",
      email: "alex@harbor.example",
      phone: "(714) 321-1421",
      zip: "92660",
      message: "We sell gifts.",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.phone).toBe("7143211421");
      expect(result.value.zip).toBe("92660");
    }
  });

  it("rejects missing fields and ZIPs outside the pilot", () => {
    const result = validateInquiry({ storeName: "", contactName: "A", email: "nope", phone: "123", zip: "90210" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.storeName).toBeTruthy();
      expect(result.errors.zip).toMatch(/outside/);
    }
  });

  it("builds a mailto fallback without inventing a delivery", () => {
    const href = inquiryMailto(
      { storeName: "Harbor Goods", contactName: "Alex Rivera", email: "alex@harbor.example", phone: "7143211421", zip: "92660", message: "" },
      "thomas@rapidual.com",
    );
    expect(href.startsWith("mailto:thomas@rapidual.com")).toBe(true);
    expect(href).toContain("Harbor");
  });
});
