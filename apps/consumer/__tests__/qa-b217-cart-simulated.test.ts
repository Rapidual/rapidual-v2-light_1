// QA repro for B-217: retail cart checkout reports success when payments is unreachable.
// Expected (correct) behavior: ok false. Observed at 7234244: ok true, "Checkout simulated".
import { presentCartPayment } from "../src/lib/payments";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));

const item = [{ productId: "p1", retailerId: "r1", name: "x", qty: 1, unitPriceCents: 500 }];

describe("B-217 cart checkout must not fake success", () => {
  it("airplane mode (FunctionsFetchError) -> ok false", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
  });
  it("function not deployed (404) -> ok false", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", message: "not found", context: { status: 404 } } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
  });
  it("mockInvoke throws (offline) -> ok false", async () => {
    mockInvoke.mockRejectedValue(new TypeError("Network request failed"));
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
  });
});
