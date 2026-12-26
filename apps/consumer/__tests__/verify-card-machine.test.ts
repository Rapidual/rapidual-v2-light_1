import { supabase } from "@/lib/supabase";
import { verifyLaundryCard } from "@/lib/payments";
import {
  authenticateLaundryCharge,
  idleVerifyState,
  reduceVerifyCard,
  secretFromRetryPayload,
  VERIFY_COPY,
} from "@/lib/verifyCardMachine";

const SECRET = "pi_test_secret_verify";

interface StripeMock {
  handleNextAction?: jest.Mock;
}

function stripeMock(): StripeMock {
  return jest.requireMock("@stripe/stripe-react-native") as StripeMock;
}

describe("verify card banner state", () => {
  it("hides the banner and sets a success toast", () => {
    const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
    expect(next.banner).toBe("hidden");
    expect(next.busy).toBe(false);
    expect(next.toast).toBe(VERIFY_COPY.success);
    expect(next.message).toBeNull();
  });

  it("keeps the banner and explains a cancel", () => {
    const next = reduceVerifyCard({ ...idleVerifyState, busy: true }, { type: "canceled" });
    expect(next.banner).toBe("visible");
    expect(next.busy).toBe(false);
    expect(next.toast).toBeNull();
    expect(next.message).toBe(VERIFY_COPY.canceled);
  });

  it("keeps the banner and shows a failure", () => {
    const next = reduceVerifyCard(idleVerifyState, { type: "failed", message: "The bank declined the check." });
    expect(next.banner).toBe("visible");
    expect(next.toast).toBeNull();
    expect(next.message).toBe("The bank declined the check.");
  });

  it("stays on the banner when there is no client secret", () => {
    const next = reduceVerifyCard(idleVerifyState, { type: "missing_secret" });
    expect(next.banner).toBe("visible");
    expect(next.busy).toBe(true);
    expect(next.toast).toBeNull();
  });

  it("keeps the banner when payments cannot be reached", () => {
    const next = reduceVerifyCard(idleVerifyState, { type: "network" });
    expect(next.banner).toBe("visible");
    expect(next.message).toBe(VERIFY_COPY.network);
  });
});

describe("authenticateLaundryCharge", () => {
  it("always asks retry, then runs the bank step with that secret", async () => {
    const lookupSecret = jest.fn(async () => ({ kind: "secret" as const, clientSecret: SECRET }));
    const nextAction = jest.fn(async () => ({ ok: true as const, status: "succeeded" as const }));
    const event = await authenticateLaundryCharge({
      orderId: "ord_1",
      lookupSecret,
      nextAction,
    });
    expect(lookupSecret).toHaveBeenCalledWith("ord_1");
    expect(nextAction).toHaveBeenCalledWith(SECRET);
    expect(reduceVerifyCard(idleVerifyState, event).banner).toBe("hidden");
  });

  it("uses the retry response secret, then records a cancel", async () => {
    const event = await authenticateLaundryCharge({
      orderId: "ord_1",
      lookupSecret: async () => ({ kind: "secret", clientSecret: SECRET }),
      nextAction: async () => ({ ok: false, reason: "canceled", message: VERIFY_COPY.canceled }),
    });
    const view = reduceVerifyCard(idleVerifyState, event);
    expect(view.banner).toBe("visible");
    expect(view.message).toBe(VERIFY_COPY.canceled);
  });

  it("keeps the banner when the bank step fails", async () => {
    const event = await authenticateLaundryCharge({
      orderId: "ord_1",
      lookupSecret: async () => ({ kind: "secret", clientSecret: SECRET }),
      nextAction: async () => ({ ok: false, reason: "failed", message: "Card was declined" }),
    });
    const view = reduceVerifyCard(idleVerifyState, event);
    expect(event).toEqual({ type: "failed", message: "Card was declined" });
    expect(view.banner).toBe("visible");
    expect(view.message).toBe("Card was declined");
  });

  it("asks for a card update when the response has no secret", async () => {
    const nextAction = jest.fn();
    const event = await authenticateLaundryCharge({
      orderId: "ord_1",
      lookupSecret: async () => ({ kind: "none" }),
      nextAction,
    });
    expect(nextAction).not.toHaveBeenCalled();
    expect(event.type).toBe("missing_secret");
    expect(reduceVerifyCard(idleVerifyState, event).banner).toBe("visible");
  });
});

describe("stripe-retry-laundry contract", () => {
  it("reads clientSecret from a 200 authentication_required body even when ok is true", () => {
    expect(secretFromRetryPayload({
      ok: true,
      code: "authentication_required",
      clientSecret: SECRET,
    })).toEqual({ kind: "secret", clientSecret: SECRET });
    expect(secretFromRetryPayload({
      code: "authentication_required",
      clientSecret: SECRET,
    })).toEqual({ kind: "secret", clientSecret: SECRET });
  });

  it("treats a paid 200 without that code as settled", () => {
    expect(secretFromRetryPayload({ ok: true, message: "This order is already paid." })).toEqual({ kind: "settled" });
  });

  it("treats a null clientSecret as missing", () => {
    expect(secretFromRetryPayload({
      ok: false,
      code: "authentication_required",
      clientSecret: null,
      message: "The bank needs to verify this card.",
    })).toEqual({ kind: "none" });
  });

  beforeEach(() => {
    const stripe = stripeMock();
    stripe.handleNextAction = jest.fn(async () => ({ paymentIntent: { status: "Succeeded" } }));
    (supabase.functions.invoke as jest.Mock).mockReset();
  });

  it("calls retry on every tap and runs handleNextAction for a 200 with that code", async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { code: "authentication_required", clientSecret: SECRET },
      error: null,
    });
    const result = await verifyLaundryCard({ orderId: "ord_1" });
    expect(supabase.functions.invoke).toHaveBeenCalledWith("stripe-retry-laundry", { body: { orderId: "ord_1" } });
    expect(stripeMock().handleNextAction).toHaveBeenCalledWith(SECRET, "rapidual://stripe-redirect");
    expect(result).toEqual({ ok: true, message: VERIFY_COPY.success });
  });

  it("still runs handleNextAction when the 200 body also sets ok", async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { ok: true, code: "authentication_required", clientSecret: SECRET },
      error: null,
    });
    const result = await verifyLaundryCard({ orderId: "ord_1" });
    expect(stripeMock().handleNextAction).toHaveBeenCalledWith(SECRET, "rapidual://stripe-redirect");
    expect(result.ok).toBe(true);
  });

  it("records cancel or failure after the bank step", async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { code: "authentication_required", clientSecret: SECRET },
      error: null,
    });
    stripeMock().handleNextAction = jest.fn(async () => ({ error: { code: "Canceled", message: "The payment has been canceled" } }));
    const canceled = await verifyLaundryCard({ orderId: "ord_1" });
    expect(canceled).toEqual({ ok: false, reason: "canceled", message: VERIFY_COPY.canceled });

    stripeMock().handleNextAction = jest.fn(async () => ({ error: { message: "Card was declined" } }));
    const failed = await verifyLaundryCard({ orderId: "ord_1" });
    expect(failed).toEqual({ ok: false, reason: "failed", message: "Card was declined" });
  });

  it("falls back when the response has no clientSecret", async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { code: "authentication_required", clientSecret: null },
      error: null,
    });
    const result = await verifyLaundryCard({ orderId: "ord_1" });
    expect(stripeMock().handleNextAction).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("needs_card");
  });

  it("reports a network failure and does not open the bank step", async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to fetch" },
    });
    const result = await verifyLaundryCard({ orderId: "ord_1" });
    expect(stripeMock().handleNextAction).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, reason: "network", message: VERIFY_COPY.network });
  });
});
