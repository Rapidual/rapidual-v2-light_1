import { fireEvent, render, waitFor } from "@testing-library/react-native";
import Codes from "../app/(admin)/codes";
import DeleteAccount from "../app/delete-account";
import { inviteWords, readCodes, wholeTyped } from "@/admin/codes";
import { toCsv } from "@/admin/sameday/export";
import { loadActiveDeletion } from "@/lib/deletionPreview";
import { isCodeProblem, shownCode } from "@/lib/promo";

const mockRpc = jest.fn(), mockRows: Record<string, unknown[]> = {};
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }), useNavigation: () => ({ addListener: () => () => undefined, setOptions: jest.fn() }), useFocusEffect: (run: () => void) => { const { useEffect } = jest.requireActual("react"); useEffect(run, [run]); } }));
jest.mock("@/lib/supabase", () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
  rpc: (...a: unknown[]) => mockRpc(...a),
  from: (t: string) => { const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => ok({ data: mockRows[t] ?? [], error: null }) }; for (const k of ["select", "eq", "in"]) q[k] = () => q; return q; },
} }));
jest.mock("@/lib/auth", () => ({ confirmAppleForDeletion: jest.fn() }));
jest.mock("@/data/repo", () => ({ deleteAccount: jest.fn() }));
jest.mock("@/lib/wipeAccount", () => ({ clearLocalAccountData: jest.fn() }));

const COAST = { code: "COAST", partner: "Coast Tower", kind: "building", percent: 15, cents: null, first_only: true, max_uses: 50, ends_on: "2027-03-26", active: true, state: "on", uses: 5, paid: 4, new_customers: 4, came_back: 2, off_cents: 780, charged_cents: 4420, refunded_cents: 0, paid_cents: 10000, unmatched: 0, cost_each_cents: 2695 };
const DESK = { ...COAST, code: "DESK10", partner: "Front desk", kind: "concierge", percent: null, cents: 1000, first_only: false, max_uses: null, ends_on: null, active: false, state: "stopped", uses: 1, paid: 1, new_customers: 0, came_back: 0, off_cents: 650, charged_cents: 700, paid_cents: 0, unmatched: 1, cost_each_cents: null };
const board = (codes: unknown[], on = true) => ({ data: { on, codes }, error: null, status: 200 });
const wrap = (ui: React.ReactElement) => render(ui);
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(mockRows)) delete mockRows[k]; });

describe("Partner codes", () => {
  it("shows who came from each, what each one cost, and an order that doesn't match", async () => {
    mockRpc.mockResolvedValue(board([COAST, DESK]));
    const view = await wrap(<Codes />);
    expect(await view.findByTestId("code-new-COAST")).toHaveTextContent(/4.*2 came back/);
    expect(view.getByTestId("code-cost-COAST")).toHaveTextContent(/\$26\.95/);
    expect(view.getByText(/^15% off, first pickup only, 50 at most, last day .*Mar.* 26$/)).toBeOnTheScreen();
    expect(view.getByText("1 more booked, not paid yet")).toBeOnTheScreen();
    // Nobody new, so there's no cost to give. It isn't $0.00.
    expect(view.getByTestId("code-cost-DESK10")).toHaveTextContent(/–/);
    expect(view.getByTestId("code-unmatched-DESK10")).toHaveTextContent(/1 paid order doesn't match what Stripe charged/);
    expect(view.queryByTestId("code-share-DESK10")).toBeNull();
    expect(view.queryByTestId("codes-off")).toBeNull();
  });
  it("says when it's off, when there are none, and when the server's older", async () => {
    mockRpc.mockResolvedValue(board([], false));
    const view = await wrap(<Codes />);
    expect(await view.findByTestId("codes-none")).toBeOnTheScreen();
    expect(view.getByTestId("codes-off")).toBeOnTheScreen();
    mockRpc.mockResolvedValue({ data: null, error: { message: "x" }, status: 404 });
    expect(await (await wrap(<Codes />)).findByTestId("codes-old")).toBeOnTheScreen();
    mockRpc.mockResolvedValue({ data: null, error: { message: "x" }, status: 500 });
    expect(await (await wrap(<Codes />)).findByText(/couldn't load|didn't load/i)).toBeOnTheScreen();
  });
  it("makes one, and won't send what the server would refuse", async () => {
    mockRpc.mockResolvedValue(board([]));
    const view = await wrap(<Codes />);
    await fireEvent.press(await view.findByTestId("codes-make"));
    await fireEvent.changeText(view.getByTestId("code-partner"), "Coast Tower");
    await fireEvent.changeText(view.getByTestId("code-word"), "coast tower");
    expect(view.getByTestId("code-word").props.value).toBe("COASTTOWER");
    await fireEvent.changeText(view.getByTestId("code-amount"), "80");
    expect(view.getByText("Use 5 to 50")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("code-create"));
    expect(mockRpc).not.toHaveBeenCalledWith("make_partner_code", expect.anything());
    await fireEvent.changeText(view.getByTestId("code-amount"), "15");
    await fireEvent.changeText(view.getByTestId("code-max"), "1,000");
    await fireEvent.press(view.getByTestId("code-lasts-none"));
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: "22023", hint: "said", message: "That code is taken. Pick another." } });
    await fireEvent.press(view.getByTestId("code-create"));
    expect(mockRpc).toHaveBeenLastCalledWith("make_partner_code", { p_code: "COASTTOWER", p_partner: "Coast Tower", p_kind: "building", p_percent: 15, p_cents: null, p_first_only: true, p_max: 1000, p_ends: null });
    expect(await view.findByTestId("code-problem")).toHaveTextContent("That code is taken. Pick another.");
  });
  it("makes one that covers store delivery too, and says so", async () => {
    mockRpc.mockResolvedValue(board([]));
    const view = await wrap(<Codes />);
    await fireEvent.press(await view.findByTestId("codes-make"));
    await fireEvent.changeText(view.getByTestId("code-partner"), "Coast Tower");
    await fireEvent.changeText(view.getByTestId("code-word"), "coast");
    await fireEvent.changeText(view.getByTestId("code-amount"), "15");
    await fireEvent.press(view.getByTestId("code-lasts-none"));
    await fireEvent.press(view.getByTestId("code-delivery-100"));
    await fireEvent.press(view.getByTestId("code-create"));
    expect(mockRpc).toHaveBeenCalledWith("make_code_with_delivery", expect.objectContaining({ p_code: "COAST", p_percent: 15, p_delivery: 100 }));
  });
  it("stops one, and counts what we paid them", async () => {
    mockRpc.mockResolvedValue(board([COAST]));
    const view = await wrap(<Codes />);
    await fireEvent.press(await view.findByTestId("code-change-COAST"));
    await fireEvent.changeText(view.getByTestId("code-paid"), "1,250");
    await fireEvent.press(view.getByTestId("code-stop"));
    expect(mockRpc).toHaveBeenCalledWith("change_partner_code", { p_code: "COAST", p_active: false, p_max: 50, p_ends: "2027-03-26", p_paid_cents: 125000 });
  });
  it("shows nothing when one of them can't be read, since the totals would be wrong", () => {
    expect(readCodes({ on: true, codes: [COAST] })?.codes).toHaveLength(1);
    for (const bad of [{ ...COAST, paid: null }, { ...COAST, cents: 500 }, { ...COAST, percent: null }, { ...COAST, state: "maybe" }]) expect(readCodes({ on: true, codes: [COAST, bad] })).toBeNull();
    expect(["", " 1,200 ", "0", "-4", "x"].map(wholeTyped)).toEqual([null, 1200, "bad", "bad", "bad"]);
  });
  it("gives a front desk words that are true", () => {
    const [coast, desk] = readCodes({ on: true, codes: [COAST, DESK] })!.codes;
    expect(inviteWords(coast!)).toBe("Use COAST for 15% off your first Rapidual laundry pickup. In the app, tap Add Promo Code on Home, then pick a time.");
    expect(inviteWords(desk!)).toMatch(/^Use DESK10 for \$10\.00 off your Rapidual laundry pickup\./);
    // A partner's name can't become a formula in the file.
    expect(toCsv([{ partner: "=HYPERLINK(1)", discount_cents: 650 }])).toBe("partner,discount_usd\r\n'=HYPERLINK(1),6.50\r\n");
  });
  it("shows a customer the word, not how we keep it", () => {
    expect(["P15-COAST", "D1000-DESK10", "WELCOME15", "CR500-ABC234"].map(shownCode)).toEqual(["COAST", "DESK10", "WELCOME15", "CR500-ABC234"]);
    expect(["That code has been used up.", "You already used that code.", "That day is full.", undefined].map(isCodeProblem)).toEqual([true, true, false, false]);
  });
});

describe("Deleting an account", () => {
  const closing = (v: object) => mockRpc.mockResolvedValue({ data: { on_demand: null, open_job: false, hold: false, driving: false, weekly: false, credit_cents: 0, driver: false, ...v }, error: null, status: 200 });
  it("says what else ends, and what a driver's record keeps", async () => {
    closing({ weekly: true, credit_cents: 500, driver: true });
    const view = await wrap(<DeleteAccount />);
    expect(await view.findByTestId("delete-account-weekly")).toHaveTextContent(/weekly pickups/);
    expect(view.getByTestId("delete-account-credit")).toHaveTextContent(/\$5\.00/);
    expect(view.getByTestId("delete-account-driver")).toHaveTextContent(/California has us keep those/);
  });
  it("adds nothing for someone with none of that", async () => {
    closing({});
    const view = await wrap(<DeleteAccount />);
    await view.findByTestId("delete-account-delete");
    expect(view.queryByTestId("delete-account-ends")).toBeNull();
    expect(view.queryByTestId("delete-account-driver")).toBeNull();
  });
  it.each([
    [{ open_job: true, on_demand: "o1" }, "We'll finish returning your bags first", /pickup in progress/, true],
    [{ hold: true }, "A payment is still open", /holding money/, false],
    [{ driving: true }, "Finish your route first", /someone's bags/, false],
  ])("waits for %j", async (v, title, why, track) => {
    closing(v);
    const view = await wrap(<DeleteAccount />);
    expect(await view.findByTestId("delete-account-active-title")).toHaveTextContent(title);
    expect(view.getByText(why)).toBeOnTheScreen();
    expect(view.queryByTestId("delete-account-track") !== null).toBe(track);
    expect(view.queryByTestId("delete-account-delete")).toBeNull();
  });
  it("still opens when the server can't say. The server checks again before it deletes", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "x" }, status: 404 });
    await waitFor(async () => expect(await loadActiveDeletion()).toBeNull());
  });
});
