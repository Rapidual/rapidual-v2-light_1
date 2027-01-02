import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { quoteLaundryCharge } from "../../../packages/utils/src/billing";
import { cancelTerms, closedText, liveCopy, onDemandPrice } from "@/components/onDemand/copy";
import { fetchOrderFees, readJob, readRules, readStatus, WAITING, type JobState } from "@/data/onDemand";
import { receiptFromRow } from "@/data/receipt";

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual("react");
  return { useRouter: () => ({ replace: mockReplace, push: mockPush, back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => mockParams, useFocusEffect: (f: () => void) => useEffect(() => f(), [f]) };
});
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaProvider: View, SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) };
});
jest.mock("@/components/map/TrackMap", () => ({ TrackMap: () => { const { Text } = jest.requireActual("react-native"); return <Text>map</Text>; } }));
let mockUuid = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `00000000-0000-4000-8000-00000000000${++mockUuid}` }));

const HOME = { id: "a0000000-0000-4000-8000-000000000001", label: "Home", line1: "210 Marine Ave", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.621, lng: -117.879, verifiedSource: "mapbox_search", geocodedLat: 33.621, geocodedLng: -117.879 };
jest.mock("@/lib/addresses", () => ({ ...jest.requireActual("@/lib/addresses"), fetchAddresses: async () => [HOME] }));
jest.mock("@/lib/live", () => ({ ownerId: async () => "u1", isLive: async () => true, currentUserId: async () => "u1" }));
const mockHold = jest.fn();
const mockCancel = jest.fn();
jest.mock("@/lib/payments", () => ({ holdForPickup: (x: unknown) => mockHold(x), cancelPickup: (...x: unknown[]) => mockCancel(...x), confirmPickupHold: jest.fn().mockResolvedValue(false) }));

const TERMS = { minBags: 2, maxBags: 10, tripFeeCents: 1499, nightFeeCents: 0, readyBy: "2027-01-06" };
const OPEN = { open: true, reason: "open", min_bags: 2, max_bags: 10, trip_fee_cents: 1499, night_fee_cents: 0, ready_by: "2027-01-06" };
let mockStatus: unknown = OPEN;
let mockJob: Record<string, unknown> | null = null;
let mockQuote: unknown = 0;
let mockDriver: unknown[] = [];
const mockRpcs: string[] = [];
let mockReceipt: unknown[] = [];
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: async (name: string) => {
      mockRpcs.push(name);
      const data = { on_demand_status: mockStatus, cancel_quote: mockQuote, job_driver_position: mockDriver, job_receipt: mockReceipt }[name] ?? null;
      return { data, error: null };
    },
    from: () => {
      const api = { select: () => api, eq: () => api, setHeader: () => api, in: () => api, limit: async () => ({ data: mockJob ? [mockJob] : [], error: null }), maybeSingle: async () => ({ data: mockJob, error: null }) };
      return api;
    },
  },
}));

import PickupNow from "../app/pickup-now";
import { ActiveHero, NowHero } from "@/components/onDemand/NowHero";
import { useHomeNow } from "@/hooks/useHomeNow";
import { usePromo } from "@/store/promo";

const job = (state: JobState, over: object = {}) => ({ id: "j1", state, mode: "on_demand", order_id: null, address_id: HOME.id, bags: 2, bag_cents: 1300, trip_fee_cents: 1499, night_fee_cents: 0, cancel_fee_cents: null, return_mode: "scheduled", ...over });
const ALEX = { first_name: "Alex", vehicle: "White Toyota Prius", plate: "8ABC123", lat: 33.631, lng: -117.879, heading: null, seen_at: "" };

beforeEach(() => {
  mockStatus = OPEN; mockJob = null; mockQuote = 0; mockDriver = []; mockReceipt = []; mockParams = {}; mockRpcs.length = 0;
  usePromo.setState({ promo: null, error: null, checking: false });
  for (const m of [mockReplace, mockPush, mockHold, mockCancel]) m.mockReset();
  mockCancel.mockResolvedValue({ ok: true, feeCents: 0 });
});

describe("the price", () => {
  it("matches the server's ladder and fees at every bag count", () => {
    for (let bags = 1; bags <= 10; bags += 1) {
      const p = onDemandPrice(bags, { ...TERMS, nightFeeCents: 500 }, "on_demand");
      expect(p.bagCents).toBe(quoteLaundryCharge(bags).amountCents);
      expect(p.totalCents).toBe(p.bagCents + 1499 + 1499 + 500);
    }
    expect(onDemandPrice(2, TERMS, "scheduled").totalCents).toBe(2799);
  });

  it("isn't shown when any part of it is missing", () => {
    expect(readStatus(OPEN)).toMatchObject({ open: true });
    for (const k of ["min_bags", "max_bags", "trip_fee_cents", "night_fee_cents", "ready_by"]) expect(readStatus({ ...OPEN, [k]: null })).toMatchObject({ open: false });
    expect(readStatus(null)).toMatchObject({ open: false, reason: "off" });
  });
});

/** The top of Home, the way Home puts it together. */
function HomeTop() {
  const now = useHomeNow(true, HOME.id);
  return now.job ? <ActiveHero job={now.job} driver={now.driver} door={null} /> : now.terms ? <NowHero addressId={HOME.id} bags={1} terms={now.terms} /> : null;
}

describe("Home", () => {
  it("shows nothing at all until it's open for that address", async () => {
    mockStatus = { open: false, reason: "off" };
    const view = await render(<HomeTop />);
    await waitFor(() => expect(mockRpcs).toContain("on_demand_status"));
    expect(view.toJSON()).toBeNull();
  });

  it("offers it with a real price, and keeps a pickup in progress one tap away", async () => {
    const view = await render(<HomeTop />);
    expect(await view.findByText(/^(A driver comes to your door|We'll show a time when a driver is free\. No time is guessed)\. From \$27\.99\.$/)).toBeTruthy();
    await fireEvent.press(view.getByTestId("home-pickup-now"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pickup-now", params: { bags: "2" } });
    mockJob = job("offering");
    const busy = await render(<HomeTop />);
    expect(await busy.findByText("Finding your driver")).toBeTruthy();
  });
});

describe("asking for a pickup", () => {
  it("puts the whole price on the button, and sends exactly what was shown", async () => {
    mockHold.mockResolvedValue({ ok: true, jobId: "j1" });
    const view = await render(<PickupNow />);
    await fireEvent.press(await view.findByTestId("now-door"));
    await fireEvent.press(view.getByTestId("now-return-fast"));
    await fireEvent.press(view.getByLabelText("Add a bag"));
    expect(view.getByText("Request pickup · $47.98")).toBeTruthy();
    await fireEvent.press(view.getByTestId("now-request"));
    expect(mockHold).toHaveBeenCalledWith(expect.objectContaining({ addressId: HOME.id, bags: 3, seenCents: 4798, handoff: "leave_at_door", returnMode: "on_demand" }));
  });

  it("takes a code off the bags and never the trip, and sends the word they typed", async () => {
    const rows = Object.fromEntries([1, 2, 3, 4].map((n) => { const q = quoteLaundryCharge(n, "P15-COAST"); return [n, { discountCents: q.discountCents, amountCents: q.amountCents }]; }));
    await act(async () => { usePromo.setState({ promo: { code: "COAST", label: "15% off your bags", rows }, error: null }); });
    mockHold.mockResolvedValueOnce({ ok: false, jobId: null, code: "code", message: "That code has been used up." });
    const view = await render(<PickupNow />);
    expect(await view.findByText("Request pickup · $26.04")).toBeTruthy();
    expect(view.getByLabelText("COAST, off your bags, −$1.95")).toBeTruthy();
    expect(view.getByLabelText("Pickup trip, $14.99")).toBeTruthy();
    await fireEvent.press(view.getByTestId("now-request"));
    expect(mockHold).toHaveBeenLastCalledWith(expect.objectContaining({ seenCents: 2604, promoCode: "COAST" }));
    // Someone else took the last one. They hear why, and see the usual price before they agree to it.
    expect(view.getByTestId("now-error")).toHaveTextContent(/That code has been used up/);
    expect(view.getByText("Request pickup · $27.99")).toBeTruthy();
    mockHold.mockResolvedValueOnce({ ok: true, jobId: "j1" });
    await fireEvent.press(view.getByTestId("now-request"));
    expect(mockHold).toHaveBeenLastCalledWith(expect.objectContaining({ seenCents: 2799, promoCode: null }));
  });

  it("lets go of a request whose card wasn't held, so the next try is a fresh one", async () => {
    mockHold.mockResolvedValue({ ok: false, jobId: "j9", code: "canceled", message: "No card was held. Tap Request when you're ready." });
    const view = await render(<PickupNow />);
    await fireEvent.press(await view.findByTestId("now-request"));
    expect(view.getByTestId("now-error")).toHaveTextContent(/No card was held/);
    expect(mockCancel).toHaveBeenCalledWith("j9", 0);
    await fireEvent.press(view.getByTestId("now-request"));
    const [a, b] = mockHold.mock.calls.map(([x]) => (x as { requestId: string }).requestId);
    expect(a).not.toBe(b);
  });

  it("says why it's closed, and when it opens", async () => {
    const now = new Date("2027-01-01T20:00:00Z");
    expect(closedText({ open: false, reason: "closed_date", opensAt: "2027-01-02T08:00:00Z", closedFor: "New Year's Day" }, now)).toBe("We're closed today for New Year's Day. It opens tomorrow at 12:00 AM.");
    mockStatus = { open: false, reason: "area" };
    const view = await render(<PickupNow />);
    expect(await view.findByText("Pick up now isn't in your area yet.")).toBeTruthy();
    await fireEvent.press(view.getByTestId("now-closed-schedule"));
    expect(mockReplace).toHaveBeenCalledWith("/schedule");
  });
});

describe("while it's on its way", () => {
  it("shows a real driver, and no made-up minutes or miles", async () => {
    mockJob = job("en_route");
    mockDriver = [ALEX];
    const view = await render(<PickupNow />);
    expect(await view.findByText("Alex is on the way")).toBeTruthy();
    expect(view.getByText("White Toyota Prius · 8ABC123")).toBeTruthy();
    expect(view.getByLabelText("Map. Alex is on the map now.")).toBeTruthy();
    expect(view.getByTestId("now-where")).toHaveTextContent("On the way to you");
    expect(view.queryByText(/\b(min|mi)\b/)).toBeNull();
  });

  it("says so when the driver's phone hasn't reported in, and the map waits for them", async () => {
    mockJob = job("accepted");
    mockDriver = [{ ...ALEX, lat: null, lng: null }];
    const view = await render(<PickupNow />);
    expect(await view.findByText("You'll see Alex here once their phone reports in.")).toBeTruthy();
    expect(view.getByTestId("now-map")).toBeTruthy();
  });

  it("offers a choice when nobody is nearby", async () => {
    mockJob = job("no_driver");
    const view = await render(<PickupNow />);
    await fireEvent.press(await view.findByTestId("now-look"));
    expect(mockRpcs).toContain("keep_looking");
    await fireEvent.press(view.getByTestId("now-instead"));
    expect(mockCancel).toHaveBeenCalledWith("j1", 0);
    expect(mockReplace).toHaveBeenCalledWith("/schedule");
  });

  it("shows the cancel fee first, and asks again if it went up", async () => {
    mockJob = job("en_route");
    mockQuote = 600;
    mockCancel.mockResolvedValueOnce({ ok: false, feeCents: 1000, message: "changed" }).mockResolvedValueOnce({ ok: true, feeCents: 1000 });
    const view = await render(<PickupNow />);
    await fireEvent.press(await view.findByTestId("now-cancel"));
    expect(await view.findByText("Cancel for $6.00")).toBeTruthy();
    await fireEvent.press(view.getByTestId("now-cancel-sheet-yes"));
    expect(await view.findByText("Cancel for $10.00")).toBeTruthy();
    expect(view.getByTestId("now-cancel-sheet-error")).toHaveTextContent(/The fee changed/);
    await fireEvent.press(view.getByTestId("now-cancel-sheet-yes"));
    expect(mockCancel.mock.calls).toEqual([["j1", 600], ["j1", 1000]]);
  });

  it("never asks someone to agree to a fee we couldn't check", async () => {
    mockJob = job("en_route");
    mockQuote = null;
    const view = await render(<PickupNow />);
    await fireEvent.press(await view.findByTestId("now-cancel"));
    expect(await view.findByText("We couldn't check the cancel fee. Try again.")).toBeTruthy();
    expect(view.queryByTestId("now-cancel-sheet-yes")).toBeNull();
  });

  it("hands over to order tracking once the bags are picked up", async () => {
    mockJob = job("picked_up", { order_id: "o1" });
    await render(<PickupNow />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/track?id=o1"));
  });

  it("says the server's limits, and no number at all without them", () => {
    const rules = readRules({ search_seconds: 420, wait_seconds: 60, cancel_free_seconds: 180 });
    expect(liveCopy(readJob(job("offering"))!, null, rules).body).toMatch(/up to 7 minutes/);
    expect(liveCopy(readJob(job("arrived"))!, null, rules).body).toMatch(/wait 1 minute\./);
    expect(cancelTerms(rules)).toMatch(/until 3 minutes after/);
    expect(readRules({ search_seconds: 420 })).toBeNull();
    for (const state of ["offering", "arrived"] as JobState[]) expect(liveCopy(readJob(job(state))!, null).body).not.toMatch(/\d/);
    expect(cancelTerms(null)).not.toMatch(/\d/);
  });

  it("has words for every step", () => {
    for (const state of [...WAITING, "canceled", "expired"] as JobState[]) {
      const copy = liveCopy(readJob(job(state))!, null);
      expect(copy.title.length * copy.body.length).toBeGreaterThan(0);
    }
    expect(liveCopy(readJob(job("canceled", { cancel_fee_cents: 600 }))!, null).body).toMatch(/\$6\.00/);
  });
});

describe("paying for it", () => {
  const order = { id: "o1", bag_count: 3, amount_cents: 3299, tip_cents: 0, paid: false, payment_status: "payment_needed", counted_at: "2027-01-05T18:00:00Z", promo_code: null };
  it("reads the trip fees, and what the hold already covered", async () => {
    mockJob = job("counted", { order_id: "o1" });
    mockReceipt = [{ kind: "hold", captured_cents: 2799 }, { kind: "difference", captured_cents: 0 }];
    const fees = await fetchOrderFees("o1");
    expect(fees).toMatchObject({ tripCents: 1499, nightCents: 0, takenCents: 2799 });
    const receipt = receiptFromRow(order, fees!)!;
    expect(receipt.lines).toMatchObject({ tierCents: 600, subtotalCents: 1800, discountCents: 0 });
    expect(receipt.amountCents! - receipt.fees!.takenCents).toBe(500);
  });
  it("leaves a scheduled order alone", async () => {
    mockJob = { id: "j2", mode: "scheduled" };
    expect(await fetchOrderFees("o1")).toBeNull();
  });
});
