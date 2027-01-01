import { act, render, screen } from "@testing-library/react-native";

const mockRpc = jest.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: [{ order_id: "o1", name: "Casey Test", back_on: "2099-01-05", back_with: "Dana" }, { order_id: "o2" }], error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: () => mockRpc() } }));
jest.mock("@/staff/components/BagScanner", () => ({ BagScanner: () => null }));
const mockOps = { world: { stops: [], bags: [{ id: "b1", orderId: "o1", tagId: "RPD-1", seq: 1, custody: "washing" }, { id: "b2", orderId: "o2", tagId: "RPD-2", seq: 1, custody: "washing" }] }, drivers: [], packBag: jest.fn() };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));

import { ScanOut } from "@/staff/components/ScanOut";
import { usePlant } from "@/staff/data/plantNames";

it("WashHQ knows whose bag it is and when it goes back, without a stop", async () => {
  await act(async () => { await usePlant.getState().load(); });
  await render(<ScanOut />);
  expect(screen.getByTestId("out-o1")).toHaveTextContent(/Casey Test.*with Dana/);
  // One with no name still has its tag.
  expect(screen.getByTestId("out-o2")).toHaveTextContent(/Laundry order/);
});
it("keeps the names it had when it can't ask", async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: "no" } });
  await act(async () => { await usePlant.getState().load(); });
  expect(usePlant.getState().orders.get("o1")?.name).toBe("Casey Test");
});
