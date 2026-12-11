import { FunctionsHttpError } from "@supabase/supabase-js";
import { submitBagCount } from "../src/data/ops";

const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } },
}));

function httpError(status: number, body: Record<string, unknown>): FunctionsHttpError {
  return new FunctionsHttpError(new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  }));
}

describe("bag charge copy", () => {
  beforeEach(() => mockInvoke.mockReset());

  it("a real FunctionsHttpError does not show the transport string or Stripe text", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: httpError(500, { message: "No such customer: cus_123" }),
    });
    const res = await submitBagCount("22222222-2222-4222-8222-222222222222", 2);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Could not record the count.");
    expect(res.message).not.toMatch(/Edge Function|non-2xx|No such |cus_/i);
  });
});
