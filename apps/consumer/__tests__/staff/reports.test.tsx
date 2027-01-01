import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { readReportRow } from "@/staff/data/reports";
import Reports from "../../app/(admin)/(tabs)/reports";

const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useRouter: () => ({ push: jest.fn() }), useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});

const row = {
  id: "r1", created_at: "2027-01-08T17:30:00Z", issue: "damage", details: "The blue shirt has a tear.", photo_path: "u/o/report-1.jpg",
  status: "open", order_id: "b4600001-0000-4000-8000-00000000ab12", retail_order_id: null, customer_name: "Casey Customer", customer_phone: "949-555-0100", email_state: "sent",
};
const calls = (name: string) => mockRpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

function server(lists: { open: unknown; resolved?: unknown }, save: unknown = { data: null, error: null }) {
  mockRpc.mockReset();
  mockRpc.mockImplementation(async (name: string, args: { p_resolved: boolean }) =>
    name === "care_case" ? { data: null, error: null, status: 200 } : name === "set_report_status" ? save : args.p_resolved ? lists.resolved ?? { data: [], error: null } : lists.open);
}

describe("admin reports", () => {
  it("shows what was reported, on which order, and by whom", async () => {
    server({ open: { data: [row], error: null } });
    const view = await render(<Reports />);
    expect(await view.findByText("Damaged item")).toBeOnTheScreen();
    expect(view.getByText(/Casey Customer · Order #AB12 · Fri, Jan 8.*9:30/)).toBeOnTheScreen();
    expect(view.getByText("The blue shirt has a tear.")).toBeOnTheScreen();
    expect(view.getByLabelText("Call Casey Customer, 949-555-0100")).toBeOnTheScreen();
    expect(view.queryByText(/didn't go out/)).toBeNull();
  });

  it("moves a report only after the server saves it", async () => {
    server({ open: { data: [row], error: null } }, { data: null, error: { message: "no" } });
    const view = await render(<Reports />);
    await fireEvent.press(await view.findByTestId("report-move-r1"));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    expect(view.getByText("Damaged item")).toBeOnTheScreen();

    server({ open: { data: [row], error: null } });
    await fireEvent.press(view.getByTestId("report-move-r1"));
    expect(await view.findByTestId("reports-empty")).toBeOnTheScreen();
    expect(calls("set_report_status")).toEqual([{ p_report: "r1", p_resolved: true }]);
  });

  it("says when the list didn't load, and never calls that empty", async () => {
    server({ open: { data: null, error: { message: "permission denied" } } });
    const view = await render(<Reports />);
    expect(await view.findByText("Reports didn't load. Try again.")).toBeOnTheScreen();
    expect(view.queryByTestId("reports-empty")).toBeNull();
    server({ open: { data: [], error: null } });
    await fireEvent.press(view.getByTestId("reports-retry"));
    expect(await view.findByText("No open reports")).toBeOnTheScreen();
  });

  it("keeps resolved reports on their own list, where they can be reopened", async () => {
    server({ open: { data: [], error: null }, resolved: { data: [{ ...row, status: "resolved" }], error: null } });
    const view = await render(<Reports />);
    await view.findByTestId("reports-empty");
    await fireEvent.press(view.getByTestId("reports-resolved"));
    await waitFor(() => expect(view.getByText("Reopen")).toBeOnTheScreen());
    expect(calls("problem_reports")).toEqual([{ p_resolved: false }, { p_resolved: true }]);
  });

  it("reads a store order, a failed email, and an issue it doesn't know", () => {
    expect(readReportRow({ ...row, issue: "new", order_id: null, retail_order_id: "c0000000-0000-4000-8000-00000000cd34", email_state: "failed", details: " ", customer_name: null }))
      .toMatchObject({ issue: "Something else", orderNumber: "#CD34", storeOrder: true, emailFailed: true, details: null, customerName: "Customer" });
    expect(readReportRow({ id: "x" })).toBeNull();
  });
});
