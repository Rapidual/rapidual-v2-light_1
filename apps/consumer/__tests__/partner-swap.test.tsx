import { fireEvent, render, screen } from "@testing-library/react-native";

const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));

import { SwapPicker } from "@/partner/SwapPicker";
import { answerOrder } from "@/partner/data";

const answers: Record<string, unknown> = {};
beforeEach(() => { jest.clearAllMocks(); mockRpc.mockImplementation(async (name: string) => ({ data: answers[name] ?? null, error: null, status: 200 })); });

describe("a local store's swap", () => {
  it("lets the store pick, and says what the customer will pay", async () => {
    answers.swap_ideas = [{ id: "p2", name: "Green mug", price_cents: 2400, image_url: null, stock: 1 }, { id: "p3", name: "Red mug", price_cents: 1500, image_url: null, stock: null }];
    const pick = jest.fn();
    const it = { id: "i1", name: "Blue mug", priceCents: 2000, qty: 3, confirmed: null, wantsSwap: true, replaces: null };
    await render(<SwapPicker item={it} need={2} onPick={pick} onClose={() => undefined} />);
    expect(await screen.findByLabelText("Send 1 Green mug. They pay $20.00 each")).toBeOnTheScreen();
    expect(screen.getByText("$24.00, they pay $20.00. You have 1 of the 2 missing")).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText("Send 2 Red mug. They pay $15.00 each"));
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: "p3" }), 2);
  });
  it("goes with the answer, and a refusal is said in the server's words", async () => {
    answers.answer_shop_order = "confirmed";
    expect(await answerOrder("o1", "s1", { i1: 1 }, { i1: { productId: "p2", qty: 2 } })).toEqual({ ok: true, state: "confirmed" });
    expect(mockRpc).toHaveBeenCalledWith("answer_shop_order", { p_order: "o1", p_store: "s1", p_items: [{ id: "i1", qty: 1, swap: { product_id: "p2", qty: 2 } }] });
    mockRpc.mockResolvedValueOnce({ data: null, error: { hint: "swap", message: "That swap won't work. Pick another one." } });
    expect(await answerOrder("o1", "s1", { i1: 1 })).toEqual({ ok: false, message: "That swap won't work. Pick another one." });
  });
});
