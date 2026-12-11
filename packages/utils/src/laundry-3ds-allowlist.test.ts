import { describe, expect, it } from "vitest";
import { laundry3dsHoldsForCustomer, sweepPaymentIntent } from "./charges";

const listed = "a35af001-0000-4000-8000-0000000000af";
const other = "b35af002-0000-4000-8000-0000000000b2";

describe("laundry 3DS allowlist", () => {
  it("global off and not listed keeps the old decline path", () => {
    const decision = laundry3dsHoldsForCustomer({ flag: undefined, allowlist: listed, customerId: other });
    expect(decision).toEqual({ enabled: false, malformed: false });
    expect(sweepPaymentIntent({
      status: "requires_action",
      attempted: true,
      holdsEnabled: decision.enabled,
    })).toBe("payment_needed");
  });

  it("global off and listed uses the 3DS path", () => {
    const decision = laundry3dsHoldsForCustomer({
      flag: "",
      allowlist: ` ${listed.toUpperCase()} `,
      customerId: listed,
    });
    expect(decision).toEqual({ enabled: true, malformed: false });
    expect(sweepPaymentIntent({
      status: "requires_action",
      attempted: true,
      errorCode: "authentication_required",
      holdsEnabled: decision.enabled,
    })).toBe("authentication_required");
  });

  it("a malformed allowlist enables nobody", () => {
    const decision = laundry3dsHoldsForCustomer({
      flag: "true",
      allowlist: `${listed},not-a-user`,
      customerId: listed,
    });
    expect(decision.malformed).toBe(true);
    expect(decision.enabled).toBe(false);
    if (decision.malformed) {
      expect(decision.reason).toContain("LAUNDRY_3DS_HOLDS_ALLOWLIST");
    }
  });

  it("global on enables every customer when the allowlist is valid", () => {
    expect(laundry3dsHoldsForCustomer({
      flag: "true",
      allowlist: listed,
      customerId: other,
    })).toEqual({ enabled: true, malformed: false });
    expect(laundry3dsHoldsForCustomer({
      flag: "on",
      allowlist: "",
      customerId: other,
    })).toEqual({ enabled: true, malformed: false });
  });
});
