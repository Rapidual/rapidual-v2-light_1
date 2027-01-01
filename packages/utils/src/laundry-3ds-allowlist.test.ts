import { describe, expect, it } from "vitest";
import { laundry3dsHoldsForCustomer, parseLaundry3dsAllowlist, sweepPaymentIntent } from "./charges.ts";

const listed = "a35af001-0000-4000-8000-0000000000af";
const other = "b35af002-0000-4000-8000-0000000000b2";

describe("laundry 3DS allowlist", () => {
  it("global off and not listed keeps the old decline path", () => {
    const decision = laundry3dsHoldsForCustomer({ flag: undefined, allowlist: listed, customerId: other });
    expect(decision).toEqual({ enabled: false, malformed: false, flagInvalid: false });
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
    expect(decision).toEqual({ enabled: true, malformed: false, flagInvalid: false });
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
    expect(decision.flagInvalid).toBe(false);
    expect(decision.enabled).toBe(false);
    if (decision.malformed) {
      expect(decision.reason).toContain("LAUNDRY_3DS_HOLDS_ALLOWLIST");
    }
  });

  it("true enables every customer and false is a kill switch", () => {
    expect(laundry3dsHoldsForCustomer({
      flag: "true",
      allowlist: listed,
      customerId: other,
    })).toEqual({ enabled: true, malformed: false, flagInvalid: false });
    expect(laundry3dsHoldsForCustomer({
      flag: " false ",
      allowlist: listed,
      customerId: listed,
    })).toEqual({ enabled: false, malformed: false, flagInvalid: false });
    expect(laundry3dsHoldsForCustomer({
      flag: undefined,
      allowlist: listed,
      customerId: listed,
    })).toEqual({ enabled: true, malformed: false, flagInvalid: false });
    const invalid = laundry3dsHoldsForCustomer({
      flag: "on",
      allowlist: listed,
      customerId: listed,
    });
    expect(invalid.enabled).toBe(false);
    expect(invalid.flagInvalid).toBe(true);
    const shouted = laundry3dsHoldsForCustomer({
      flag: "TRUE",
      allowlist: listed,
      customerId: listed,
    });
    expect(shouted.enabled).toBe(false);
    expect(shouted.flagInvalid).toBe(true);
  });

  it("ignores empty allowlist tokens and still rejects a non-UUID", () => {
    expect(laundry3dsHoldsForCustomer({
      flag: undefined,
      allowlist: ` ${listed} , , ${listed.toUpperCase()} , `,
      customerId: listed,
    })).toEqual({ enabled: true, malformed: false, flagInvalid: false });
    expect(parseLaundry3dsAllowlist(`${listed},not-a-user`).ok).toBe(false);
  });
});
