import { FunctionsHttpError } from "@supabase/supabase-js";
import { presentSavePaymentMethod, presentTipPayment } from "../src/lib/payments";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));

function httpError(status: number, body: Record<string, unknown>): FunctionsHttpError {
  return new FunctionsHttpError(new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  }));
}

describe("payment copy hides FunctionsHttpError and raw Stripe text", () => {
  beforeEach(() => mockInvoke.mockReset());

  it("a tip charge 500 does not show the transport string or the Stripe body", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: httpError(500, { message: "No such payment_intent: pi_123_secret_abc" }),
    });
    const res = await presentTipPayment("order-1", 200);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Payment didn't go through. Nothing was charged.");
    expect(res.message).not.toMatch(/Edge Function|non-2xx|No such |secret/i);
  });

  it("a card-save 401 does not show the transport string", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: httpError(401, { message: "Edge Function returned a non-2xx status code" }),
    });
    const res = await presentSavePaymentMethod("order-1");
    expect(res.ok).toBe(false);
    expect(res.message).not.toMatch(/Edge Function|non-2xx/i);
  });
});
