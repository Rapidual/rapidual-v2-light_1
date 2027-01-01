import { Linking } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";

const ORDER = "22222222-2222-4222-8222-222222222222";
const mockRow = { value: null as { order_id: string; custody: string } | null, lost: false };
jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "w1" } } } }) },
    from: () => ({
      select: () => ({ ilike: () => ({ maybeSingle: async () => (mockRow.lost ? { data: null, error: { message: "TypeError: Network request failed", code: "" }, status: 0 } : { data: mockRow.value && { id: "b1", ...mockRow.value }, error: null }) }) }),
    }),
  },
}));
jest.mock("@/staff/data/ops", () => ({ ...jest.requireActual("@/staff/data/ops"), supabaseConfigured: () => true, loadLiveOps: async () => ({ mode: "error", message: "down" }) }));

import { useOps } from "@/staff/store/manifest";
import { IntakeOrder } from "@/staff/components/IntakeOrder";

const scan = () => useOps.getState().intakeScan("RPL-22222222-B1");

describe("what WashHQ hears when a scan is refused", () => {
  beforeEach(() => { mockRow.lost = false; useOps.setState({ live: true }); });

  it.each([
    [null, /^We don't know that tag\..*\(714\) 321-1421/],
    ["tagged", /driver's pickup hasn't reached us yet\. Ask them to open Rapidual/],
    ["washing", /^That bag is already in\.$/],
    ["delivered", /already went back\. Set it aside and call us/],
  ])("%s", async (custody, says) => {
    mockRow.value = custody ? { order_id: ORDER, custody } : null;
    expect(await scan()).toMatch(says);
  });

  it("no signal never reads as off shift", async () => {
    mockRow.lost = true;
    const said = await scan();
    expect(said).toMatch(/^No signal/);
    expect(said).not.toMatch(/offline/i);
  });
});

it("a bag nobody can find has a next step", async () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  useOps.setState({
    world: {
      stops: [],
      bags: [{ id: "b1", orderId: ORDER, tagId: "RPL-22222222-B1", seq: 1, custody: "at_washhq" }, { id: "b2", orderId: ORDER, tagId: "RPL-22222222-B2", seq: 2, custody: "picked_up" }],
    } as never,
  });
  const view = await render(<IntakeOrder orderId={ORDER} />);
  expect(view.getByText(/Ask the driver to look in the car/)).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("intake-call"));
  expect(open).toHaveBeenCalledWith(expect.stringMatching(/^tel:/));
});
