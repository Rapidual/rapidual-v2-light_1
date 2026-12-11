import * as nativePayments from "../src/lib/payments";
import * as webPayments from "../src/lib/payments.web";

const { presentCartPayment } = webPayments;

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));

const item = [{ productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 1, unitPriceCents: 348 }];

describe("web cart checkout", () => {
  beforeEach(() => mockInvoke.mockReset());

  it.each([
    ["backend healthy", { data: { ok: true, clientSecret: "s", retailOrderId: "r" }, error: null }],
    ["backend error", { data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: { status: 500 } } }],
  ])("%s stays unpaid and never calls stripe-charge-cart", async (_name, response) => {
    mockInvoke.mockResolvedValue(response);
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Finish this payment in the Rapidual app. You have not been charged.");
    expect(res.message).not.toMatch(/simulated|non-2xx|Edge Function/i);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("web exports every runtime symbol the native payments module exports", () => {
    const missing = Object.keys(nativePayments).filter((key) => !(key in webPayments));
    expect(missing).toEqual([]);
  });
});
