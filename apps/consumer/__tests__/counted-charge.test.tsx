import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { countedChargeDetail, countedChargeFromRow, countedChargeTitle, type CountedCharge } from "@/data/countedCharge";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { CountedChargeCard } from "@/components/CountedChargeCard";
import { watchOrder } from "@/lib/orderChannel";
import { supabase } from "@/lib/supabase";
import { useSeenCharges } from "@/store/seenCharges";
import { Text } from "react-native";

const ID = "a1111111-1111-4111-8111-111111111111";
const mockFetch = jest.fn();
jest.mock("@/data/countedCharge", () => ({
  ...jest.requireActual("@/data/countedCharge"),
  fetchCountedCharge: (id?: string) => mockFetch(id),
}));
jest.mock("expo-router", () => ({ useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));

const row = (over: Record<string, unknown> = {}) => ({
  id: ID, bag_count: 3, estimated_bag_count: 3, amount_cents: 1530, counted_at: "2026-12-23T18:00:00Z", paid: true, payment_status: "charged", ...over,
});
const charge = (over: Record<string, unknown> = {}) => countedChargeFromRow(row(over)) as CountedCharge;

type Handler = (message: { payload: unknown }) => void;
function fakeChannel() {
  const seen: { broadcast: Handler; status: (s: string) => void } = { broadcast: () => {}, status: () => {} };
  const api = { on: jest.fn(), subscribe: jest.fn() };
  api.on.mockImplementation((_type: string, _filter: unknown, run: Handler) => { seen.broadcast = run; return api; });
  api.subscribe.mockImplementation((run: (s: string) => void) => { seen.status = run; return api; });
  (supabase.channel as jest.Mock).mockImplementation(() => api);
  return { api, seen };
}

beforeEach(() => {
  mockFetch.mockReset();
  (supabase.channel as jest.Mock).mockClear();
  (supabase.removeChannel as jest.Mock).mockClear();
});

describe("counted charge", () => {
  it("says what WashHQ counted and what was charged", () => {
    expect(countedChargeTitle(charge())).toBe("WashHQ counted 3 bags · $15.30 charged");
    expect(countedChargeTitle(charge({ bag_count: 1, amount_cents: 700 }))).toBe("WashHQ counted 1 bag · $7.00 charged");
    expect(countedChargeDetail(charge())).toBeNull();
    expect(countedChargeDetail(charge({ estimated_bag_count: 2 }))).toBe("You booked 2 bags. You pay for what WashHQ counts.");
  });

  it.each([
    ["not counted", { counted_at: null }],
    ["counted, card not charged yet", { paid: false, payment_status: "charging" }],
    ["card declined", { paid: false, payment_status: "payment_needed" }],
    ["no amount recorded", { amount_cents: null }],
  ])("never says charged when %s", (_name, over) => {
    expect(countedChargeFromRow(row(over))).toBeNull();
  });

  it("opens the receipt, and closes", async () => {
    const onReceipt = jest.fn();
    const onDismiss = jest.fn();
    const view = await render(<CountedChargeCard charge={charge()} onReceipt={onReceipt} onDismiss={onDismiss} />);
    await fireEvent.press(view.getByLabelText("WashHQ counted 3 bags · $15.30 charged. View receipt"));
    await fireEvent.press(view.getByLabelText("Close"));
    expect(onReceipt).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("remembers a closed card once", () => {
    useSeenCharges.setState({ ids: [] });
    useSeenCharges.getState().markSeen(ID);
    useSeenCharges.getState().markSeen(ID);
    expect(useSeenCharges.getState().ids).toEqual([ID]);
  });
});

describe("the card appears while the screen is open", () => {
  function Probe({ orderId, watchId }: { orderId?: string; watchId?: string }) {
    const found = useCountedCharge(orderId, watchId);
    return <Text>{found ? countedChargeTitle(found) : "none"}</Text>;
  }

  it("when the order in progress is charged, and stays when a later read fails", async () => {
    const { seen } = fakeChannel();
    mockFetch.mockResolvedValue(null);
    const view = await render(<Probe watchId={ID} />);
    await waitFor(() => expect(supabase.channel).toHaveBeenCalledWith(`order-${ID}`, { config: { private: true } }));
    expect(view.getByText("none")).toBeOnTheScreen();
    mockFetch.mockResolvedValue(charge());
    await act(async () => seen.broadcast({ payload: { stage: "at_washhq" } }));
    await waitFor(() => expect(view.getByText("WashHQ counted 3 bags · $15.30 charged")).toBeOnTheScreen());
    mockFetch.mockResolvedValue(undefined);
    await act(async () => seen.broadcast({ payload: { stage: "washing" } }));
    expect(view.getByText("WashHQ counted 3 bags · $15.30 charged")).toBeOnTheScreen();
  });
});

describe("one live channel per order", () => {
  it("is shared by Home and Track, and leaves with the last one", async () => {
    const { seen } = fakeChannel();
    const home = jest.fn();
    const track = jest.fn();
    const leaveHome = watchOrder(ID, home);
    await waitFor(() => expect(supabase.channel).toHaveBeenCalledTimes(1));
    seen.status("SUBSCRIBED");
    const leaveTrack = watchOrder(ID, track);
    expect(supabase.channel).toHaveBeenCalledTimes(1);
    expect(home).toHaveBeenCalledWith(null);
    expect(track).toHaveBeenCalledWith(null);
    seen.broadcast({ payload: { stage: "washing" } });
    expect(home).toHaveBeenLastCalledWith({ stage: "washing" });
    expect(track).toHaveBeenLastCalledWith({ stage: "washing" });
    leaveTrack();
    expect(supabase.removeChannel).not.toHaveBeenCalled();
    leaveHome();
    leaveHome();
    expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
  });

  it("rejoins once after a failed join, then stops", async () => {
    const { seen } = fakeChannel();
    const leave = watchOrder(ID, jest.fn());
    await waitFor(() => expect(supabase.channel).toHaveBeenCalledTimes(1));
    seen.status("TIMED_OUT");
    expect(supabase.channel).toHaveBeenCalledTimes(2);
    seen.status("TIMED_OUT");
    expect(supabase.channel).toHaveBeenCalledTimes(2);
    leave();
  });

  it("never joins if the screen closed first", async () => {
    fakeChannel();
    watchOrder(ID, jest.fn())();
    await act(async () => { await Promise.resolve(); });
    expect(supabase.channel).not.toHaveBeenCalled();
    watchOrder("not-an-order", jest.fn())();
    expect(supabase.channel).not.toHaveBeenCalled();
  });
});
