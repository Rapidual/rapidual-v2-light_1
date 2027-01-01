import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { readBagCountCase, type BagCountCase } from "@/staff/data/bagCountCase";

const mockFetch = jest.fn();
const mockResolve = jest.fn();
jest.mock("@/staff/data/bagCountCase", () => ({ ...jest.requireActual("@/staff/data/bagCountCase"), fetchBagCountCase: () => mockFetch(), resolveBagCount: (...a: unknown[]) => mockResolve(...a) }));
jest.mock("@/staff/data/reports", () => ({ reportPhotoUrl: async () => null }));

import { BagCountPanel } from "@/staff/components/BagCountPanel";

const base: BagCountCase = { claimedBags: 2, countedBags: 3, bookedBags: 2, scannedBags: 3, promoCode: null, paid: true, photos: ["a/b.jpg"], refundCents: 0, startedWith: null, failure: null, choices: [] };
const LADDER = [0, 700, 1300, 1800, 2200];
const priced = (c: BagCountCase): BagCountCase => ({ ...c, choices: Array.from({ length: c.countedBags - 1 }, (_, i) => ({ bags: i + 1, cents: LADDER[c.countedBags]! - LADDER[i + 1]! })) });
const done = jest.fn();
const show = async (over: Partial<BagCountCase> = {}, resolved = false) => {
  mockFetch.mockResolvedValue(priced({ ...base, ...over }));
  const view = await render(<BagCountPanel claimId="c1" customer="Nora" resolved={resolved} onDone={done} />);
  await waitFor(() => expect(view.getByTestId("count-case-c1")).toBeTruthy());
  return view;
};
beforeEach(() => { done.mockReset(); mockResolve.mockReset(); });

it("refunds the difference for the count the admin picks, after asking", async () => {
  mockResolve.mockResolvedValue(null);
  const view = await show({ countedBags: 4, claimedBags: 2 });
  expect(view.getByTestId("count-refund")).toHaveTextContent("Refund $9.00");
  await fireEvent.press(view.getByTestId("count-right-more"));
  expect(view.getByTestId("count-refund")).toHaveTextContent("Refund $4.00");
  await fireEvent.press(view.getByTestId("count-refund"));
  expect(mockResolve).not.toHaveBeenCalled();
  expect(view.getByText(/Nora pays for 3 bags instead of 4 bags/)).toBeTruthy();
  await fireEvent.press(view.getByTestId("count-confirm-yes"));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(mockResolve).toHaveBeenCalledWith("c1", 3);
});

it("keeps the count", async () => {
  mockResolve.mockResolvedValue(null);
  const view = await show();
  await fireEvent.press(view.getByTestId("count-keep"));
  await fireEvent.press(view.getByTestId("count-confirm-yes"));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledWith("c1", null));
});

it("shows why it failed, and stays put", async () => {
  mockResolve.mockResolvedValue("Stripe didn't answer. Try again. It can't be sent twice.");
  const view = await show();
  await fireEvent.press(view.getByTestId("count-refund"));
  await fireEvent.press(view.getByTestId("count-confirm-yes"));
  await waitFor(() => expect(view.getByText(/It can't be sent twice/)).toBeTruthy());
  expect(done).not.toHaveBeenCalled();
});

it("a refund that started can only be finished with the same count", async () => {
  const view = await show({ countedBags: 4, startedWith: 3, claimedBags: 2, failure: "Card closed" });
  expect(view.queryByTestId("count-right")).toBeNull();
  expect(view.queryByTestId("count-keep")).toBeNull();
  expect(view.getByTestId("count-refund")).toHaveTextContent("Finish the $4.00 refund");
  expect(view.getByText("The refund didn't go through. Card closed")).toBeTruthy();
});

it("offers no refund when nothing was charged, or the count is already fixed", async () => {
  const unpaid = await show({ paid: false });
  expect(unpaid.queryByTestId("count-refund")).toBeNull();
  expect(unpaid.getByTestId("count-unpaid")).toBeTruthy();
  const fixed = await show({ countedBags: 2 });
  expect(fixed.queryByTestId("count-refund")).toBeNull();
  expect(fixed.getByText(/nothing to refund/)).toBeTruthy();
});

it("reads the server's answer, and refuses one it doesn't understand", () => {
  expect(readBagCountCase({ claimed_bags: 2, counted_bags: 3, scanned_bags: 3, paid: true, photos: ["x", 4], refunds: [{ cents: 400, to_bags: 2, status: "pending" }, { cents: 100, to_bags: 2, status: "failed", failure: "no" }] }))
    .toMatchObject({ refundCents: 400, startedWith: 2, failure: "no", photos: ["x"], bookedBags: null });
  expect(readBagCountCase({ claimed_bags: "2" })).toBeNull();
});
