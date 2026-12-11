/** QA UI tests for B-249 (PR #58 a05ee27). Real wallet store + real savedCards; only supabase.functions.invoke is faked. */
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import PaymentMethods from "../app/payment-methods";
import { supabase } from "@/lib/supabase";
import { useWallet } from "@/store/wallet";

const invoke = supabase.functions.invoke as unknown as jest.Mock;
const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };
const mc = { id: "pm_mc", brand: "Mastercard", last4: "0005", exp: "11/28", isDefault: false };
const amex = { id: "pm_amex", brand: "Amex", last4: "8431", exp: "01/29", isDefault: false };

type Reply = { data: unknown; error: unknown } | Error;
function route(h: Record<string, () => Reply | Promise<Reply>>) {
  invoke.mockImplementation(async (_n: string, o: { body: { action: string } }) => {
    const r = await (h[o.body.action] ?? (() => { throw new Error("unexpected " + o.body.action); }))();
    if (r instanceof Error) throw r;
    return r;
  });
}
const ok = (cards: unknown[]) => ({ data: { ok: true, cards }, error: null });
const acts = () => invoke.mock.calls.map((c) => c[1].body.action);
const noFake = (v: { queryByText: (t: RegExp) => unknown }) => {
  expect(v.queryByText(/4242/)).toBeNull();
  expect(v.queryByText(/5566/)).toBeNull();
  expect(v.queryByText(/Sample/i)).toBeNull();
};

beforeEach(() => {
  useWallet.setState({ cards: [], status: "idle", busy: false, pendingId: null });
  invoke.mockReset();
});

describe("B-249 screen: double tap (own file: leaves React act state dirty for later tests)", () => {
  async function open() {
    route({ list: () => ok([visa, mc, amex]) });
    await useWallet.getState().hydrate();
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    invoke.mockClear();
    return v;
  }
  it("double tap on Remove sends one detach; rows are disabled while in flight", async () => {
    const v = await open();
    let fin: (r: Reply) => void = () => undefined;
    route({ list: () => ok([visa, amex]), detach: () => new Promise<Reply>((r) => { fin = r; }) });
    const btn = v.getByLabelText("Remove Mastercard card ending in 0005");
    fireEvent.press(btn);
    fireEvent.press(btn);
    fireEvent.press(v.getByLabelText("Remove Amex card ending in 8431"));
    await waitFor(() => expect(v.getByLabelText("Remove Amex card ending in 8431").props.accessibilityState.disabled).toBe(true));
    expect(acts().filter((a) => a === "detach")).toHaveLength(1);
    expect(v.getByRole("button", { name: "Add payment method" })).toBeDisabled();
    fin({ data: { ok: true }, error: null });
    await waitFor(() => expect(useWallet.getState().pendingId).toBeNull());
    await waitFor(() => expect(v.queryByText(/Mastercard/)).toBeNull());
    expect(acts().filter((a) => a === "detach")).toHaveLength(1);
  });
});
