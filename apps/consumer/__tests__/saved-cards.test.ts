import { supabase } from "@/lib/supabase";
import { listSavedCards } from "@/lib/payments";
import { savedCardsFromPayload } from "@/lib/savedCards";
import { SAMPLE_CARDS } from "../test-fixtures/sample-cards";

const invoke = supabase.functions.invoke as unknown as jest.Mock;

const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };

describe("saved card list", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("treats an empty list as loaded, not as an error", () => {
    expect(savedCardsFromPayload({ ok: true, cards: [] })).toEqual({ ok: true, cards: [] });
    expect(savedCardsFromPayload({ ok: true })).toEqual({ ok: true, cards: [] });
  });

  it("keeps only display fields from a real card", () => {
    expect(savedCardsFromPayload({
      ok: true,
      cards: [{ ...visa, number: "4242424242424242", cvc: "123" }],
    })).toEqual({ ok: true, cards: [visa] });
  });

  it("rejects a payload that is not a card list", () => {
    expect(savedCardsFromPayload(null)).toEqual({ ok: false });
    expect(savedCardsFromPayload({ ok: false, cards: SAMPLE_CARDS })).toEqual({ ok: false });
    expect(savedCardsFromPayload({ ok: true, cards: [{ ...visa, last4: "4242424242424242" }] })).toEqual({ ok: false });
    expect(savedCardsFromPayload({ ok: true, cards: "4242" })).toEqual({ ok: false });
  });

  it("returns ok false when the function errors, even if a body includes cards", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, cards: SAMPLE_CARDS }, error: { message: "offline" } });
    await expect(listSavedCards()).resolves.toEqual({ ok: false });
    expect(invoke).toHaveBeenCalledWith("stripe-payment-methods", { body: { action: "list" } });
  });

  it("returns ok false when the request throws", async () => {
    invoke.mockRejectedValueOnce(new Error("network"));
    await expect(listSavedCards()).resolves.toEqual({ ok: false });
  });

  it("returns the server list when the call succeeds", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, cards: [visa] }, error: null });
    await expect(listSavedCards()).resolves.toEqual({ ok: true, cards: [visa] });
  });

  it("returns an empty list when the customer has no cards", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, cards: [] }, error: null });
    await expect(listSavedCards()).resolves.toEqual({ ok: true, cards: [] });
  });
});
