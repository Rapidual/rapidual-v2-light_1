import { describe, expect, it } from "vitest";
import { containsForbiddenPii, driverFirstName, redactAddress, redactPersonName, stripContactFields } from "./pii.ts";

describe("PII redaction", () => {
  it("keeps first name and last initial only", () => {
    expect(redactPersonName("Jane Marie Smith")).toBe("Jane S.");
    expect(redactPersonName("Jane")).toBe("Jane");
    expect(redactPersonName("  ")).toBeNull();
    expect(redactPersonName("Jane 714-555-0199")).toBe("Jane");
  });

  it("masks the street to neighborhood and ZIP unless authorized", () => {
    const address = {
      line1: "123 Secret Street",
      line2: "Apt 4",
      city: "Newport Beach",
      zip: "92660",
      neighborhood: "Newport Beach",
    };
    expect(redactAddress(address, false)).toBe("Newport Beach 92660");
    expect(redactAddress(address, false)).not.toContain("Secret");
    expect(redactAddress(address, true)).toContain("123 Secret Street");
  });

  it("never keeps phone, email, or street fields on a public row", () => {
    const cleaned = stripContactFields({
      id: "abc",
      phone: "7145550199",
      email: "jane@example.com",
      line1: "123 Secret Street",
      bag_count: 2,
    });
    expect(cleaned).toEqual({ id: "abc", bag_count: 2 });
    expect(containsForbiddenPii("call 714-555-0199")).toBe(true);
    expect(containsForbiddenPii("jane@example.com")).toBe(true);
    expect(containsForbiddenPii("Newport Beach 92660")).toBe(false);
  });

  it("shows only the driver first name", () => {
    expect(driverFirstName("Alex Rivera")).toBe("Alex");
    expect(driverFirstName(null)).toBeNull();
  });
});
