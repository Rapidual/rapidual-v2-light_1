import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockPush = jest.fn(), mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
jest.mock("@/lib/live", () => ({ isLive: async () => true, currentUserId: async () => "u1", ownerId: async () => "u1" }));
const mockPhoto = { picked: "file:///p.jpg" as string | null, stored: "u1/o1/report-1.jpg" as string | null };
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => mockPhoto.picked, uploadReportPhoto: async () => mockPhoto.stored }));
const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { code: "", message: "Network request failed" }, status: 0 }));
const mockInvoke = jest.fn(async (_name: string, _args?: unknown) => ({ data: { ok: true }, error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), functions: { invoke: (n: string, a: unknown) => mockInvoke(n, a) } } }));
const mockOps = { world: { stops: [] as unknown[], bags: [] as unknown[] }, drivers: [{ id: "d1", name: "Dana Lee", online: true }], packBag: jest.fn() };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));
jest.mock("@/staff/components/BagScanner", () => ({ BagScanner: ({ onScan }: { onScan: (c: string) => void }) => { const { Pressable } = jest.requireActual("react-native"); return <Pressable testID="scan" onPress={() => onScan("rpl-1-b1")} />; } }));
jest.mock("@/staff/components/StaffPhoto", () => ({ StaffPhoto: () => null }));

import MakeRight from "../app/make-right/[id]";
import { dayLabel } from "@rapidual/shared";
import { CareCard, careNews, untilLabel, useOrderCare } from "@/components/care/CareCard";
import { BagTimes } from "@/components/track/BagTimes";
import { readCare, readCase } from "@/data/care";
import { forgetCare, refreshCare } from "@/lib/care";
import { CarePanel } from "@/staff/components/CarePanel";
import { packing, ScanOut } from "@/staff/components/ScanOut";
import { trackedOrderFromRow } from "@/data/track";

function OnReport() { return <CareCard orderId="o1" care={useOrderCare("o1")} />; }
const options = (over = {}) => ({ home_at: "2026-12-28T20:00:00Z", until: "2026-12-30T20:00:00Z", address_id: "a1", bags: 3, can_rewash: true, can_refund: true, refund_cents: 1800, can_claim_damage: true, damage_left_cents: 10000, rewash: null, refund: null, damage: null, ...over });
const slot = (date: string, label: string, hour: string) => ({ service_date: date, window_label: label, starts_at: `${date}T${hour}:00:00Z`, ends_at: `${date}T20:00:00Z`, route_id: "r", route_name: "R", schedule_source: "route", return_date: "2027-01-05", return_closed: null });
beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = { id: "o1" };
  Object.assign(mockPhoto, { picked: "file:///p.jpg", stored: "u1/o1/report-1.jpg" });
  for (const k of Object.keys(mockAnswers)) delete mockAnswers[k];
  forgetCare();
  mockAnswers.laundry_care = { enabled: true, outtake: true, bag_times: true };
  mockAnswers.available_pickup_days = [slot("2026-12-31", "8–10 AM", "16"), slot("2026-12-31", "10 AM–12 PM", "18"), slot("2027-01-04", "8–10 AM", "16")];
});

describe("on Report a problem", () => {
  it("offers only what the server will do, and says until when", async () => {
    mockAnswers.care_options = options({ can_refund: false });
    await render(<OnReport />);
    expect(await screen.findByTestId("care-rewash")).toBeOnTheScreen();
    expect(screen.queryByTestId("care-refund")).toBeNull();
    expect(screen.getByText("We cover up to $100")).toBeOnTheScreen();
    expect(screen.getByTestId("care-until")).toHaveTextContent(/^A rewash is open until .* at 12:00 PM\.$/);
    await fireEvent.press(screen.getByTestId("care-damage"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/make-right/[id]", params: { id: "o1", kind: "damage" } });
  });
  it("isn't there while it's off, or before it's home", async () => {
    mockAnswers.laundry_care = { enabled: false };
    const off = await render(<OnReport />);
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("laundry_care", undefined));
    expect(mockRpc).not.toHaveBeenCalledWith("care_options", expect.anything());
    await off.unmount();
    mockAnswers.laundry_care = { enabled: true };
    mockAnswers.care_options = options({ home_at: null });
    await refreshCare();
    await render(<OnReport />);
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("care_options", { p_order: "o1" }));
    expect(screen.queryByTestId("care")).toBeNull();
  });
  it("says where each ask stands", () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const c = readCare(options({
      rewash: { order_id: "r1", stage: "scheduled", scheduled_for: soon }, refund: { open: true, answer: null },
      damage: [{ item: "coat", asked_cents: 6000, paid_cents: 1300, open: true, answer: null }, { item: "scarf", asked_cents: 2000, paid_cents: 2000, open: false, answer: null }, { item: "sock", asked_cents: 500, paid_cents: 0, open: false, answer: "It was like that." }],
    }))!;
    expect(careNews(c)).toEqual([`Your free rewash is booked for ${dayLabel(soon)}.`, "You asked for a full refund. We're looking at it.", "We're looking at your claim for the coat. $13 is already on its way.", "We paid you $20 for the scarf.", "It was like that."]);
    expect(untilLabel("2026-12-30T20:00:00Z", new Date("2026-12-29T20:00:00Z"))).toBe("tomorrow at 12:00 PM");
  });
});

describe("making it right", () => {
  it("books a rewash on a day the route runs", async () => {
    mockAnswers.care_options = options();
    mockAnswers.book_rewash = "r1";
    await render(<MakeRight />);
    await fireEvent.press(await screen.findByTestId("day-2027-01-04"));
    expect(screen.queryByTestId("slot-10 AM–12 PM")).toBeNull();
    await fireEvent.press(screen.getByTestId("slot-8–10 AM"));
    expect(screen.getByTestId("right-send")).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("right-note"), " Stain on two collars ");
    await fireEvent.press(screen.getByTestId("right-send"));
    expect(await screen.findByText("Your rewash is booked")).toBeOnTheScreen();
    expect(screen.getByText(/8–10 AM\. .*There's nothing to pay\./)).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledWith("book_rewash", { p_order: "o1", p_starts_at: "2027-01-04T16:00:00Z", p_bags: 1, p_note: "Stain on two collars", p_photo: null });
    await fireEvent.press(screen.getByTestId("right-see"));
    expect(mockReplace).toHaveBeenCalledWith("/track?id=r1");
  });
  it("says the server's reason, and shows the days again", async () => {
    mockAnswers.care_options = options();
    await render(<MakeRight />);
    await fireEvent.press(await screen.findByTestId("slot-8–10 AM"));
    await fireEvent.changeText(screen.getByTestId("right-note"), "Stain");
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "That time isn't open anymore. Pick another." }, status: 400 } as never);
    await fireEvent.press(screen.getByTestId("right-send"));
    expect(await screen.findByTestId("right-error")).toHaveTextContent("That time isn't open anymore. Pick another.");
    expect(mockRpc.mock.calls.filter(([n]) => n === "available_pickup_days")).toHaveLength(2);
  });
  it("needs a photo and an amount inside the limit for damage, and sends nothing if the photo didn't upload", async () => {
    mockParams = { id: "o1", kind: "damage" };
    mockAnswers.care_options = options();
    mockAnswers.claim_damage = null;
    await render(<MakeRight />);
    await fireEvent.changeText(await screen.findByTestId("right-item"), "Blue wool coat");
    await fireEvent.changeText(screen.getByTestId("right-note"), "Torn sleeve");
    await fireEvent.changeText(screen.getByTestId("right-worth"), "120");
    await fireEvent.press(screen.getByTestId("right-photo"));
    expect(screen.getByText("We cover up to $100 on this order.")).toBeOnTheScreen();
    expect(screen.getByTestId("right-send")).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("right-worth"), "$60.50");
    mockPhoto.stored = null;
    await fireEvent.press(screen.getByTestId("right-send"));
    expect(await screen.findByTestId("right-error")).toHaveTextContent("Your photo didn't upload, so nothing was sent. Try again.");
    expect(mockRpc).not.toHaveBeenCalledWith("claim_damage", expect.anything());
    mockPhoto.stored = "u1/o1/report-1.jpg";
    await fireEvent.press(screen.getByTestId("right-send"));
    expect(await screen.findByTestId("right-done")).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledWith("claim_damage", { p_order: "o1", p_item: "Blue wool coat", p_cents: 6050, p_note: "Torn sleeve", p_photo: "u1/o1/report-1.jpg" });
  });
  it("says so once it's closed, and what happened", async () => {
    mockParams = { id: "o1", kind: "refund" };
    mockAnswers.care_options = options({ can_refund: false, refund: { open: true, answer: null } });
    await render(<MakeRight />);
    expect(await screen.findByText("You asked for a full refund. We're looking at it.")).toBeOnTheScreen();
    expect(screen.queryByTestId("right-send")).toBeNull();
  });
});

describe("the admin's answer", () => {
  const ask = (over = {}) => ({ id: "c1", order_id: "o1", wants: "damage", item: "coat", asked_cents: 6000, decided_cents: null, open: true, answer: null, home_at: null, asked_at: null, card_cents: 1300, damage_left_cents: 10000, by_hand_cents: null, by_hand_how: null, rewash_for: null, refund: null, ...over });
  const panel = (done = jest.fn()) => <CarePanel claimId="c1" customer="Casey" resolved={false} onDone={done} ordinary={null} />;
  it("splits damage between the card and by hand, and works out the rest", async () => {
    mockAnswers.care_case = ask();
    mockAnswers.decide_damage = null;
    await render(panel());
    await fireEvent.changeText(await screen.findByTestId("care-amount"), "50");
    expect(screen.getByTestId("care-split")).toHaveTextContent("$13.00 can go back to their card. You'll need to pay the other $37.00 another way.");
    await fireEvent.press(screen.getByTestId("care-pay"));
    mockAnswers.care_case = ask({ decided_cents: 5000, card_cents: 0, refund: { cents: 1300, failed: false, unsure: false, failure: null } });
    await fireEvent.press(screen.getByTestId("care-confirm-yes"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("refund-order", { body: { orderId: "o1", cents: 1300, reason: "damage", note: "Damaged: coat", requestId: "c1" } }));
    expect(mockRpc).toHaveBeenCalledWith("decide_damage", { p_claim: "c1", p_cents: 5000 });
    expect(await screen.findByText("Pay Casey $37.00, then say how. They'll get a notification.")).toBeOnTheScreen();
    expect(screen.queryByTestId("care-no")).toBeNull();
  });
  it("tries a refund again for the same amount, with the same id", async () => {
    mockAnswers.care_case = ask({ wants: "refund", item: null, asked_cents: 1800, card_cents: 1800, refund: { cents: 1800, failed: true, unsure: false, failure: "Card closed" } });
    await render(panel());
    expect(await screen.findByText("The refund didn't go through. Card closed")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("care-pay"));
    await fireEvent.press(screen.getByTestId("care-confirm-yes"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("refund-order", { body: { orderId: "o1", cents: 1800, reason: "quality", note: "Asked for a full refund", requestId: "c1" } }));
    expect(mockRpc).not.toHaveBeenCalledWith("decide_damage", expect.anything());
  });
  it("can say no, in words they'll read", async () => {
    mockAnswers.care_case = ask();
    mockAnswers.decline_care = null;
    const done = jest.fn();
    await render(panel(done));
    await fireEvent.press(await screen.findByTestId("care-no"));
    expect(screen.getByTestId("care-no-send")).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("care-why"), "It was worn before.");
    mockAnswers.care_case = ask({ open: false, answer: "It was worn before." });
    await fireEvent.press(screen.getByTestId("care-no-send"));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(mockRpc).toHaveBeenCalledWith("decline_care", { p_claim: "c1", p_answer: "It was worn before." });
  });
  it("leaves an ordinary report alone", () => {
    expect(readCase(null)).toBeNull();
    expect(readCase({ id: "c1", order_id: "o1", wants: null })).toBeNull();
  });
});

describe("scanning out", () => {
  const bag = (n: number, custody: string, orderId = "o1111111-0000-4000-8000-00000000abcd") => ({ id: `b${n}`, tagId: `RPL-1-B${n}`, orderId, custody, seq: n });
  it("counts an order as packed only when every bag is", () => {
    expect(packing([bag(1, "ready"), bag(2, "washing"), bag(3, "ready", "o2"), bag(4, "counted", "o3")] as never)).toEqual([
      { orderId: bag(1, "x").orderId, packed: 1, total: 2, left: ["RPL-1-B2"] }, { orderId: "o2", packed: 1, total: 1, left: [] }]);
  });
  it("says which bag is still missing, and who takes them back", async () => {
    mockOps.world = { stops: [{ orderId: bag(1, "x").orderId, customerName: "Casey", kind: "laundry_return", serviceDate: "2030-01-07", assignedDriverId: "d1" }], bags: [bag(1, "washing"), bag(2, "washing")] };
    mockOps.packBag.mockImplementation(async () => { mockOps.world = { ...mockOps.world, bags: [bag(1, "ready"), bag(2, "washing")] }; return null; });
    const view = await render(<ScanOut />);
    await fireEvent.press(screen.getByTestId("scan"));
    expect(await screen.findByText("RPL-1-B1 is packed")).toBeOnTheScreen();
    await view.rerender(<ScanOut />);
    expect(screen.getByText("1 of 2 bags packed")).toBeOnTheScreen();
    expect(screen.getByText("Still to find: RPL-1-B2")).toBeOnTheScreen();
    expect(screen.getByText(/^Goes back .*, with Dana$/)).toBeOnTheScreen();
    mockOps.packBag.mockResolvedValue("That bag is already packed");
    await fireEvent.press(screen.getByTestId("scan"));
    expect(await screen.findByText("That bag is already packed")).toBeOnTheScreen();
  });
});

describe("each bag's own times", () => {
  it("come from that bag's scans, oldest first", async () => {
    const o = trackedOrderFromRow({ id: "o1", scheduled_for: "2026-12-28T18:00:00Z", created_at: "2026-12-27T18:00:00Z", stage: "at_washhq", bag_count: 1, stops: [], bags: [{ id: "b1", bag_events: [{ to_status: "at_washhq", created_at: "2026-12-28T21:00:00Z" }, { to_status: "picked_up", created_at: "2026-12-28T18:30:00Z" }, { to_status: "mystery", created_at: "2026-12-28T18:31:00Z" }] }] }, [])!;
    expect(o.bagScans.b1!.map((s) => s.to)).toEqual(["picked_up", "at_washhq"]);
    await render(<BagTimes tag={{ id: "b1", tagId: "RPL-1-B1", seq: 1, custody: "at_washhq" }} scans={o.bagScans.b1!} />);
    expect(screen.queryByTestId("bag-times-RPL-1-B1")).toBeNull();
    await fireEvent.press(screen.getByRole("button"));
    expect(screen.getByTestId("bag-times-RPL-1-B1")).toHaveTextContent(/Picked up.*10:30 AM.*1:00 PM/);
  });
});
