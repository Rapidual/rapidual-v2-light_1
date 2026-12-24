import { describe, expect, it } from "vitest";
import { laundryClientHold } from "./charges.ts";

describe("owner retry client contract", () => {
  it("gives the app a stable code, a short message, and a retry hint", () => {
    expect(laundryClientHold("payment_in_progress")).toEqual({
      ok: false,
      code: "payment_in_progress",
      message: "A payment is already in progress. Try again in a moment.",
      retry_after: 30,
    });
    expect(laundryClientHold("previous_charge_open")).toEqual({
      ok: false,
      code: "previous_charge_open",
      message: "The previous charge is still open. Try again in a moment.",
      retry_after: 30,
    });
    expect(laundryClientHold("payment_provider_unavailable")).toEqual({
      ok: false,
      code: "payment_provider_unavailable",
      message: "The card network is unavailable. Try again in a moment.",
      retry_after: 30,
    });
  });
});
