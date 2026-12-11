/**
 * QA-added checks for PR #43 (6abc4be). Not in the repo.
 * Run: copy into <worktree>/apps/consumer/__tests__/ and `npx jest pr43.qa`.
 * Tests named "KNOWN DEFECT" document a bug found by QA and are expected to FAIL on 6abc4be.
 */
import { applyPaymentSheetError, chargeCart, paymentSheetFailure } from "../src/lib/cartCharge";
import { checkoutAttemptIdForCart, resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { parseServerTimestamp, retailActivityItem } from "../src/lib/retailActivity";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } },
}));

const MILK = { productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 2, unitPriceCents: 348 };
const SWEPT = "A processing error occurred. This PaymentIntent could not be updated because it has a status of canceled.";
const TIMED_OUT = "Your checkout timed out. Tap to try again.";
const DECLINED = "Your card was declined. You have not been charged.";
const NOW = Date.parse("2026-12-10T20:00:00.000Z");

type SheetErr = { code?: string; message?: string; stripeErrorCode?: string };
const sheet = (e: SheetErr) => paymentSheetFailure(e as { code?: string; message?: string });

function retail(status: string, createdAt: string, now = NOW) {
  return retailActivityItem({ id: "ord_1", status, subtotalCents: 696, createdAt, itemCount: 2 }, now);
}

beforeEach(() => {
  resetCheckoutAttemptForTests();
  mockInvoke.mockReset();
});

describe("5. swept-error detection", () => {
  it("maps the real iOS PaymentSheet shape {code:'Failed', message:'...status of canceled'} to the timeout copy", () => {
    expect(sheet({ code: "Failed", message: SWEPT })).toBe(TIMED_OUT);
  });

  it("KNOWN DEFECT P43-2: the same error carried in stripeErrorCode (Stripe RN exposes it) is not read", () => {
    // Stripe RN StripeError has stripeErrorCode; code is only Failed/Canceled/Timeout.
    expect(sheet({ code: "Failed", message: "Something went wrong", stripeErrorCode: "payment_intent_unexpected_state" })).toBe(TIMED_OUT);
  });

  it("KNOWN DEFECT P43-2 (decline relabel): a decline whose text mentions cancel is relabeled as a timeout", () => {
    const decline = { code: "Failed", message: "Your card was declined. The payment_intent was canceled.", stripeErrorCode: "card_declined" };
    expect(sheet(decline)).toBe(DECLINED);
  });

  it("an ordinary decline stays a decline", () => {
    expect(sheet({ code: "Failed", message: "Your card was declined." })).toBe(DECLINED);
    expect(sheet({ code: "Failed", message: "Your card has insufficient funds." })).toBe(DECLINED);
  });

  it("user-dismissed sheet stays 'Payment canceled'", () => {
    expect(sheet({ code: "Canceled", message: "The payment has been canceled" })).toBe("Payment canceled. You have not been charged.");
  });

  it("note: payment_intent_unexpected_state for a SUCCEEDED intent is labeled a timeout", () => {
    const succeeded = { code: "Failed", message: "This PaymentIntent could not be updated because it has a status of succeeded.", stripeErrorCode: "payment_intent_unexpected_state" };
    expect(sheet(succeeded)).not.toBe(TIMED_OUT);
  });

  it("raw Stripe text and secrets are never shown", () => {
    const raw = sheet({ code: "Failed", message: "No such payment_intent: pi_123_secret_abc" });
    expect(raw).not.toMatch(/pi_|secret/);
  });
});

describe("1. retry attempt id after a swept checkout", () => {
  it("sheet error for a swept PI -> next id is new", () => {
    const first = checkoutAttemptIdForCart([MILK]);
    applyPaymentSheetError({ code: "Failed", message: SWEPT });
    expect(checkoutAttemptIdForCart([MILK])).not.toBe(first);
  });

  it("KNOWN DEFECT P43-1: server 409 checkout_restart (order canceled by the #36 sweep) keeps the dead id", async () => {
    const first = checkoutAttemptIdForCart([MILK]);
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsHttpError", context: { status: 409, json: async () => ({ ok: false, code: "checkout_restart", message: "This checkout was canceled. Start a new checkout." }) } },
    });
    const res = await chargeCart([MILK]);
    expect(res.ok).toBe(false);
    expect(checkoutAttemptIdForCart([MILK])).not.toBe(first);
  });

  it("#39 contract kept: 500 checkout_restart reuses the id", async () => {
    const first = checkoutAttemptIdForCart([MILK]);
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsHttpError", context: { status: 500, json: async () => ({ ok: false, code: "checkout_restart" }) } },
    });
    await chargeCart([MILK]);
    expect(checkoutAttemptIdForCart([MILK])).toBe(first);
  });

  it("#39 contract kept: network failure reuses the id", async () => {
    const first = checkoutAttemptIdForCart([MILK]);
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError" } });
    await chargeCart([MILK]);
    expect(checkoutAttemptIdForCart([MILK])).toBe(first);
  });
});

describe("2-4, 7. Activity rows", () => {
  it("fresh pending checkout (5 min) is shown as upcoming / Pending payment", () => {
    const row = retail("pending_payment", new Date(NOW - 5 * 60_000).toISOString());
    expect(row?.status).toBe("upcoming");
    expect(row?.subtitle).toMatch(/Pending payment/);
  });

  it("pending_payment stays visible at 30 min and at 1 ms younger; the server sets canceled", () => {
    // Backend confirmed there is no client clock window and no is_stale flag.
    const halfHour = new Date(NOW - 30 * 60_000).toISOString();
    const younger = new Date(NOW - 30 * 60_000 + 1).toISOString();
    expect(retail("pending_payment", halfHour)?.status).toBe("upcoming");
    expect(retail("pending_payment", younger)?.subtitle).toMatch(/Pending payment/);
  });

  it("paid / in-progress / delivered are never hidden, even if old", () => {
    const old = "2026-11-01T00:00:00.000Z";
    expect(retail("paid", old)).not.toBeNull();
    expect(retail("out_for_delivery", old)).not.toBeNull();
    expect(retail("delivered", old)).not.toBeNull();
    expect(retail("canceled", old)?.status).toBe("canceled");
  });

  it("offset timestamps (+00:00, -07:00) still show a pending checkout", () => {
    expect(retail("pending_payment", "2026-12-10T12:00:00-07:00")?.status).toBe("upcoming");
    expect(retail("pending_payment", "2026-12-10T19:50:00+00:00")?.status).toBe("upcoming");
  });

  it("Postgres-style 'YYYY-MM-DD HH:MM:SS+00' parses (Hermes/V8 leniency)", () => {
    expect(Number.isFinite(parseServerTimestamp("2026-12-10 19:00:00+00"))).toBe(true);
    expect(retail("pending_payment", "2026-12-10 19:00:00+00")?.status).toBe("upcoming");
  });

  it("a timestamp with no zone is read as UTC", () => {
    expect(parseServerTimestamp("2026-12-10T19:00:00")).toBe(Date.parse("2026-12-10T19:00:00Z"));
  });

  it("KNOWN DEFECT P43-5: device clock 31 min ahead hides a 1-min-old pending checkout", () => {
    const created = new Date(NOW - 60_000).toISOString();
    const deviceNow = NOW + 31 * 60_000;
    expect(retail("pending_payment", created, deviceNow)).not.toBeNull();
  });

  it("DST fall-back day: pending rows stay visible regardless of the device clock", () => {
    const now = Date.parse("2026-11-01T09:30:00.000Z");
    expect(retail("pending_payment", "2026-11-01T08:00:00.000Z", now)?.status).toBe("upcoming");
    expect(retail("pending_payment", "2026-11-01T09:10:00.000Z", now)?.status).toBe("upcoming");
  });

  it("invalid created_at does not hide a pending row", () => {
    expect(retail("pending_payment", "not-a-date")).not.toBeNull();
  });
});
