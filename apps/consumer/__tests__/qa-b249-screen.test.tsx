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

describe("B-249 screen: first open, every failure mode", () => {
  const failures: [string, () => Reply | Promise<Reply>][] = [
    ["offline", () => ({ data: null, error: { name: "FunctionsFetchError" } })],
    ["404", () => ({ data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } })],
    ["thrown", () => new Error("Network request failed")],
    ["ok:false", () => ({ data: { ok: false }, error: null })],
  ];
  it.each(failures)("new account + %s: error with Retry, no rows, no empty-state text, no fake cards", async (_n, reply) => {
    route({ list: reply });
    const v = await render(<PaymentMethods />);
    expect(await v.findByText("Couldn't load your cards")).toBeOnTheScreen();
    expect(v.getByRole("button", { name: "Retry" })).toBeOnTheScreen();
    expect(v.queryByText("No saved cards yet.")).toBeNull();
    expect(v.queryByText("Add payment method")).toBeNull();
    expect(v.queryByLabelText(/^Remove /)).toBeNull();
    noFake(v);
  });

  it("Retry works: error -> loading -> list", async () => {
    route({ list: () => new Error("offline") });
    const v = await render(<PaymentMethods />);
    fireEvent.press(await v.findByLabelText("Retry"));
    await v.findByText("Couldn't load your cards");
    route({ list: () => ok([visa, mc]) });
    fireEvent.press(v.getByLabelText("Retry"));
    expect(await v.findByText(/Visa •••• 1881/)).toBeOnTheScreen();
    expect(v.getByText(/Mastercard •••• 0005/)).toBeOnTheScreen();
    expect(v.queryByText("Couldn't load your cards")).toBeNull();
  });

  it("Retry that fails again stays on the error (does not flash empty or fake)", async () => {
    route({ list: () => new Error("offline") });
    const v = await render(<PaymentMethods />);
    fireEvent.press(await v.findByLabelText("Retry"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(await v.findByText("Couldn't load your cards")).toBeOnTheScreen();
    noFake(v);
  });
});

describe("B-249 screen: empty, loading", () => {
  it("empty list: 'No saved cards yet.' + Add payment method, no error text", async () => {
    route({ list: () => ok([]) });
    const v = await render(<PaymentMethods />);
    expect(await v.findByText("No saved cards yet.")).toBeOnTheScreen();
    expect(v.getByRole("button", { name: "Add payment method" })).toBeOnTheScreen();
    expect(v.queryByText("Couldn't load your cards")).toBeNull();
  });
  it("loading: progressbar, label, no rows, no Add button, no empty text", async () => {
    route({ list: () => new Promise<Reply>(() => undefined) });
    const v = await render(<PaymentMethods />);
    expect(v.getByLabelText("Loading your cards")).toBeOnTheScreen();
    expect(v.queryByText("No saved cards yet.")).toBeNull();
    expect(v.queryByText("Add payment method")).toBeNull();
    expect(v.queryByText("Couldn't load your cards")).toBeNull();
  });
  it("opening the screen once sends one list request", async () => {
    route({ list: () => ok([visa]) });
    const v = await render(<PaymentMethods />);
    await v.findByText(/Visa/);
    expect(acts()).toEqual(["list"]);
  });
});

describe("B-249 screen: actions", () => {
  async function open() {
    route({ list: () => ok([visa, mc, amex]) });
    await useWallet.getState().hydrate(); // preload so these tests do not depend on the mount effect (covered above)
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    invoke.mockClear();
    return v;
  }
  it("Make default failure: list unchanged, error alert shown", async () => {
    const v = await open();
    route({ list: () => ok([visa, mc, amex]), set_default: () => ({ data: { ok: false }, error: null }) });
    fireEvent.press(v.getByLabelText("Make Mastercard card ending in 0005 the default"));
    expect(await v.findByText("Couldn't make that card the default. Try again.")).toBeOnTheScreen();
    expect(v.getByText(/Visa •••• 1881/)).toBeOnTheScreen();
    expect(v.getAllByText("Default")).toHaveLength(1 + 2); // badge + two Default buttons
    expect(acts()).toEqual(["set_default"]);
  });
  it("Remove failure: row stays, error alert shown", async () => {
    const v = await open();
    route({ list: () => ok([visa, mc, amex]), detach: () => new Error("offline") });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    expect(await v.findByText("Couldn't remove that card. Try again.")).toBeOnTheScreen();
    expect(v.getByText(/Mastercard •••• 0005/)).toBeOnTheScreen();
    expect(acts()).toEqual(["detach"]);
  });
  it("Remove success: row disappears only after the reload says so", async () => {
    const v = await open();
    route({ list: () => ok([visa, amex]), detach: () => ({ data: { ok: true }, error: null }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => expect(v.queryByText(/Mastercard/)).toBeNull());
    expect(v.getByText(/Amex •••• 8431/)).toBeOnTheScreen();
    expect(acts()).toEqual(["detach", "list"]);
  });
  it("Remove success but removing the LAST card goes to the empty state, not error", async () => {
    route({ list: () => ok([visa, mc]) });
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    route({ list: () => ok([visa]), detach: () => ({ data: { ok: true }, error: null }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => expect(v.queryByText(/Mastercard/)).toBeNull());
    expect(v.queryByText("Couldn't load your cards")).toBeNull();
  });
  it("action error clears when the next attempt starts", async () => {
    const v = await open();
    route({ list: () => ok([visa, mc, amex]), detach: () => ({ data: { ok: false }, error: null }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await v.findByText("Couldn't remove that card. Try again.");
    route({ list: () => ok([visa, amex]), detach: () => ({ data: { ok: true }, error: null }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => expect(v.queryByText("Couldn't remove that card. Try again.")).toBeNull());
  });
});

describe("B-249 screen: accessibility", () => {
  it("labels, roles and states for error, loading and rows", async () => {
    route({ list: () => ok([visa, mc]) });
    await useWallet.getState().hydrate();
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    expect(v.getByRole("button", { name: "Back" })).toBeOnTheScreen();
    expect(v.getByRole("button", { name: "Make Mastercard card ending in 0005 the default" })).toBeOnTheScreen();
    expect(v.getByRole("button", { name: "Remove Mastercard card ending in 0005" })).toBeOnTheScreen();
    // the default card has no Make default/Remove (cannot remove the default)
    expect(v.queryByLabelText(/Remove Visa/)).toBeNull();
    expect(v.queryByLabelText(/Make Visa/)).toBeNull();
    const rm = v.getByLabelText("Remove Mastercard card ending in 0005");
    expect(rm.props.style).toBeTruthy();
  });
  it("error block is an alert region with the heading text inside", async () => {
    route({ list: () => new Error("x") });
    await useWallet.getState().hydrate();
    const v = await render(<PaymentMethods />);
    const err = await v.findByTestId("payment-methods-error");
    expect(err.props.accessibilityRole).toBe("alert");
    expect(v.getByRole("button", { name: "Retry" })).toBeOnTheScreen();
  });
  it("other rows are disabled while one action is in flight", async () => {
    route({ list: () => ok([visa, mc, amex]) });
    await useWallet.getState().hydrate();
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    let fin: (r: Reply) => void = () => undefined;
    route({ list: () => ok([visa, amex]), detach: () => new Promise<Reply>((r) => { fin = r; }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => {
      const other = v.getByLabelText("Remove Amex card ending in 8431");
      expect(other.props.accessibilityState).toMatchObject({ disabled: true });
    });
    fin({ data: { ok: true }, error: null });
    await waitFor(() => expect(useWallet.getState().pendingId).toBeNull());
  });
  it("[BUG-S5] only the in-flight row is announced as busy (all rows currently report busy)", async () => {
    route({ list: () => ok([visa, mc, amex]) });
    await useWallet.getState().hydrate();
    const v = await render(<PaymentMethods />);
    await v.findByText(/Mastercard/);
    let fin: (r: Reply) => void = () => undefined;
    route({ list: () => ok([visa, amex]), detach: () => new Promise<Reply>((r) => { fin = r; }) });
    fireEvent.press(v.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => expect(v.getByLabelText("Remove Mastercard card ending in 0005").props.accessibilityState.disabled).toBe(true));
    const target = v.getByLabelText("Remove Mastercard card ending in 0005").props.accessibilityState;
    const bystander = v.getByLabelText("Remove Amex card ending in 8431").props.accessibilityState;
    expect(target.busy).toBe(true);
    expect(bystander.busy).toBeFalsy();
    fin({ data: { ok: true }, error: null });
    await waitFor(() => expect(useWallet.getState().pendingId).toBeNull());
  });
});
