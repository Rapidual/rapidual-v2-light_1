import { Linking } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

const ORDER = "22222222-2222-4222-8222-222222222222";
const mockRow = { value: null as { order_id: string; custody: string } | null, lost: false };
const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    auth: { getSession: async () => ({ data: { session: { user: { id: "w1" } } } }) },
    from: () => ({
      select: () => ({ eq: () => ({ neq: () => ({ maybeSingle: async () => ({ data: mockRow.value && { id: "b1", ...mockRow.value }, error: null }) }) }), ilike: () => ({ maybeSingle: async () => (mockRow.lost ? { data: null, error: { message: "TypeError: Network request failed", code: "" }, status: 0 } : { data: mockRow.value && { id: "b1", ...mockRow.value }, error: null }) }) }),
    }),
  },
}));
jest.mock("@/staff/data/ops", () => ({ ...jest.requireActual("@/staff/data/ops"), supabaseConfigured: () => true, loadLiveOps: async () => ({ mode: "error", message: "down" }) }));

import { useOps } from "@/staff/store/manifest";
import { MissingBags } from "@/staff/components/MissingBags";
import { useMissing } from "@/staff/store/missing";
import { missingWords } from "@/components/track/MissingBagNote";
import { IntakeOrder } from "@/staff/components/IntakeOrder";

const scan = () => useOps.getState().intakeScan("RPL-22222222-B1");

describe("what WashHQ hears when a scan is refused", () => {
  beforeEach(() => { mockRpc.mockResolvedValue({ data: null, error: null, status: 200 }); mockRow.lost = false; useOps.setState({ live: true }); });

  it.each([
    [null, /^We don't know that bag\..*\(714\) 321-1421/],
    ["tagged", /driver's pickup hasn't reached us yet\. Ask them to open Rapidual/],
    ["washing", /^That bag is already in\.$/],
    ["delivered", /already went back\. Set it aside and call us/],
  ])("%s", async (custody, says) => {
    mockRow.value = custody ? { order_id: ORDER, custody } : null;
    expect(await scan()).toMatch(says);
  });

  it("a hamper nobody scanned goes on the order that's open, and isn't guessed at when none is", async () => {
    mockRow.value = null;
    mockRpc.mockImplementation(async (fn: string) => ({ data: fn === "take_hamper" ? { seq: 3, added: true, bags: 3 } : null, error: null, status: 200 }));
    expect(await useOps.getState().intakeScan("RPD 4K7Q 9M")).toMatch(/isn't on an order yet\. Open its order/);
    expect(await useOps.getState().intakeScan("RPD 4K7Q 9M", ORDER)).toBeNull();
    expect(mockRpc).toHaveBeenLastCalledWith("take_hamper", { p_order: ORDER, p_code: "RPD 4K7Q 9M" });
    expect(useOps.getState().took).toEqual({ seq: 3, added: true, bags: 3 });
  });

  it("some other square code isn't looked up", async () => {
    mockRpc.mockClear();
    expect(await useOps.getState().intakeScan("WIFI:S:Cafe;;")).toMatch(/^That isn't a bag code/);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("no signal never reads as off shift", async () => {
    mockRow.lost = true;
    const said = await scan();
    expect(said).toMatch(/^No signal/);
    expect(said).not.toMatch(/offline/i);
  });
});

describe("a bag nobody can find", () => {
  const two = [{ id: "b1", orderId: ORDER, tagId: "RPL-22222222-B1", seq: 1, custody: "at_washhq" }, { id: "b2", orderId: ORDER, tagId: "RPL-22222222-B2", seq: 2, custody: "picked_up" }];
  const bag = { id: "m1", orderId: ORDER, bagId: "b2", tag: "RPL-22222222-B2", seq: 2, of: 2, paidBags: null, note: "Not in the car", held: false, late: false, at: new Date().toISOString(), name: "Nora P", phone: null };
  beforeEach(() => { mockRpc.mockReset(); mockRpc.mockResolvedValue({ data: [], error: null, status: 200 }); useOps.setState({ live: true, world: { stops: [], bags: two } as never }); useMissing.setState({ on: true, bags: [] }); });
  const swipe = async (node: Parameters<typeof fireEvent>[0]) => { await fireEvent(node, "accessibilityAction", { nativeEvent: { actionName: "activate" } }); };

  it("calls us on a server that doesn't know about them yet", async () => {
    useMissing.setState({ on: false });
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const view = await render(<IntakeOrder orderId={ORDER} />);
    await fireEvent.press(view.getByTestId("intake-call"));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^tel:/));
  });

  it("is reported once it's been looked for, and the one nobody scanned is offered", async () => {
    const view = await render(<IntakeOrder orderId={ORDER} />);
    await fireEvent.press(view.getByTestId("missing-open"));
    expect(view.queryByTestId("missing-bag-1")).toBeNull();
    expect(view.getByText(/The rest of the order goes on without it/)).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("missing-note"), " Not in the car ");
    await swipe(view.getByTestId("missing-confirm"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("report_missing_bag", { p_bag: "b2", p_note: "Not in the car" }));
  });

  it("says why it didn't save, and keeps what they typed", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "TypeError: Network request failed", code: "" }, status: 0 });
    const view = await render(<IntakeOrder orderId={ORDER} />);
    await fireEvent.press(view.getByTestId("missing-open"));
    await swipe(view.getByTestId("missing-confirm"));
    await waitFor(() => expect(view.getByTestId("missing-problem")).toHaveTextContent(/^No signal/));
    expect(view.getByTestId("missing-note")).toBeOnTheScreen();
  });

  it("is closed as found with a tap, and as lost only with a swipe", async () => {
    useMissing.setState({ bags: [bag] });
    const view = await render(<MissingBags />);
    expect(view.getByText("The rest went ahead. We told Nora P.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("missing-lost"));
    expect(mockRpc).not.toHaveBeenCalled();
    await swipe(view.getByTestId("missing-lost-confirm"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("close_missing_bag", { p_id: "m1", p_found: false }));
    useMissing.setState({ bags: [bag] });
    const again = await render(<MissingBags />);
    await fireEvent.press(again.getByTestId("missing-found"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("close_missing_bag", { p_id: "m1", p_found: true }));
  });

  it("found too late, it waits until they have it", async () => {
    useMissing.setState({ bags: [{ ...bag, late: true }] });
    const view = await render(<MissingBags />);
    await fireEvent.press(view.getByText("Nora has it"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("missing_bag_returned", { p_id: "m1" }));
  });

  it("scanning it is finding it", async () => {
    mockRow.value = null; mockRow.lost = false;
    mockRpc.mockImplementation(async (fn: string) => ({ data: fn === "scan_missing_bag" ? { status: "found", late: true } : [], error: null, status: 200 }));
    expect(await scan()).toBeNull();
    expect(useOps.getState().found).toEqual({ late: true });
  });
});

describe("what the customer reads", () => {
  const m = { id: "m1", seq: 2, of: 3, status: "open", late: false, held: false, charged: false, back: false } as const;
  it.each([
    [m, /The rest of your order is going ahead.*only pay for the bags we count/],
    [{ ...m, charged: true }, /as soon as we find it\.$/],
    [{ ...m, held: true }, /You haven't been charged/],
    [{ ...m, status: "lost" as const }, /We're sorry/],
    [{ ...m, status: "found" as const, late: true }, /no extra charge/],
  ])("%j", (one, says) => { expect(missingWords(one)?.body).toMatch(says); });
  it("nothing once it's back with the rest, or back with them", () => {
    expect(missingWords({ ...m, status: "found" })).toBeNull();
    expect(missingWords({ ...m, status: "found", late: true, back: true })).toBeNull();
  });
});
