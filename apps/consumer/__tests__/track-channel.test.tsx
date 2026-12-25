import { act, render, waitFor } from "@testing-library/react-native";
import { useTrackedOrder } from "@/hooks/useTrackedOrder";
import { supabase } from "@/lib/supabase";
import { useBagTags } from "@/hooks/useBagTags";
import type { TrackedOrder } from "@/data/track";
import { Text } from "react-native";

const ID = "a1111111-1111-4111-8111-111111111111";
const mockFetchTrack = jest.fn();
jest.mock("@/data/track", () => ({ ...jest.requireActual("@/data/track"), fetchTrack: (id: string) => mockFetchTrack(id) }));

const order = (over: Partial<TrackedOrder> = {}): TrackedOrder => ({
  id: ID, routeId: "oc-santaana-central", stage: "driver_enroute_pickup", bagCount: 2, scheduledFor: "2026-12-23T19:00:00Z",
  address: { line1: "100 Test Street", lat: 33.6, lng: -117.8 }, driver: { id: "d1", name: "Maya" },
  pickup: null, back: null, photos: [], stepTimes: {}, bagScans: {}, ...over,
});

function Probe() {
  const { status, live } = useTrackedOrder(ID);
  return <Text>{`${status} ${live ? `${live.etaMinutes} min` : "no location"}`}</Text>;
}

type Handler = (message: { payload: unknown }) => void;
function fakeChannels() {
  const handlers: Record<string, Handler> = {};
  const statuses: Record<string, (s: string) => void> = {};
  (supabase.channel as jest.Mock).mockImplementation((topic: string) => {
    const api = { on: jest.fn(), subscribe: jest.fn() };
    api.on.mockImplementation((_t: string, _f: unknown, run: Handler) => { handlers[topic] = run; return api; });
    api.subscribe.mockImplementation((run: (s: string) => void) => { statuses[topic] = run; return api; });
    return api;
  });
  return { handlers, statuses };
}
const ROUTE = "route:oc-santaana-central";
const fix = { lat: 33.61, lng: -117.81, gps: true, nextOrderId: ID, etaMinutes: 9 };

describe("live driver location", () => {
  beforeEach(() => {
    mockFetchTrack.mockReset();
    (supabase.channel as jest.Mock).mockClear();
    (supabase.removeChannel as jest.Mock).mockClear();
  });

  it("joins the private route channel only while the driver is on the way", async () => {
    fakeChannels();
    mockFetchTrack.mockResolvedValue({ status: "ready", order: order({ stage: "washing" }) });
    const view = await render(<Probe />);
    await waitFor(() => expect(view.getByText("ready no location")).toBeOnTheScreen());
    await waitFor(() => expect(supabase.channel).toHaveBeenCalledWith(`order-${ID}`, { config: { private: true } }));
    expect(supabase.channel).not.toHaveBeenCalledWith(ROUTE, expect.anything());
    view.unmount();
  });

  it("shows a real fix, ignores a made-up one, and drops it when it goes quiet", async () => {
    const { handlers } = fakeChannels();
    mockFetchTrack.mockResolvedValue({ status: "ready", order: order() });
    const view = await render(<Probe />);
    await waitFor(() => expect(supabase.channel).toHaveBeenCalledWith(
      ROUTE, expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
    ));
    expect(supabase.realtime.setAuth).toHaveBeenCalled();
    // What builds before this one send, including the 0 that read as "Arriving now".
    await act(async () => handlers[ROUTE]!({ payload: { lat: 33.6, lng: -117.8, etaMinutes: 0 } }));
    expect(view.getByText("ready no location")).toBeOnTheScreen();
    jest.useFakeTimers();
    try {
      await act(async () => handlers[ROUTE]!({ payload: fix }));
      expect(view.getByText("ready 9 min")).toBeOnTheScreen();
      await act(async () => { jest.advanceTimersByTime(2 * 60_000 + 1); });
      expect(view.getByText("ready no location")).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
    view.unmount();
  });

  it("logs a channel failure once and does not retry in a loop", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { statuses } = fakeChannels();
    mockFetchTrack.mockResolvedValue({ status: "ready", order: order() });
    const view = await render(<Probe />);
    await waitFor(() => expect(statuses[ROUTE]).toBeDefined());
    statuses[ROUTE]!("TIMED_OUT");
    statuses[ROUTE]!("CHANNEL_ERROR");
    expect((supabase.channel as jest.Mock).mock.calls.filter(([topic]) => topic === ROUTE)).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    view.unmount();
    warn.mockRestore();
  });

  it("reads the order again on a change, and keeps it when a read fails", async () => {
    const { handlers } = fakeChannels();
    mockFetchTrack.mockResolvedValue({ status: "ready", order: order({ stage: "washing" }) });
    const view = await render(<Probe />);
    await waitFor(() => expect(handlers[`order-${ID}`]).toBeDefined());
    const reads = mockFetchTrack.mock.calls.length;
    mockFetchTrack.mockResolvedValue({ status: "error" });
    await act(async () => handlers[`order-${ID}`]!({ payload: { stage: "quality_check" } }));
    expect(mockFetchTrack.mock.calls.length).toBe(reads + 1);
    expect(view.getByText("ready no location")).toBeOnTheScreen();
    view.unmount();
  });
});

describe("private bags channel", () => {
  it("subscribes with private: true and the current access token", async () => {
    function Bags() {
      useBagTags("a1111111-1111-4111-8111-111111111111");
      return null;
    }
    const view = await render(<Bags />);
    await waitFor(() =>
      expect(supabase.channel).toHaveBeenCalledWith(
        "bags-a1111111-1111-4111-8111-111111111111",
        expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
      ),
    );
    expect(supabase.realtime.setAuth).toHaveBeenCalled();
    view.unmount();
  });

  it("refetches when the bags channel subscribes and resubscribes once after a timeout", async () => {
    const api: { on: jest.Mock; subscribe: jest.Mock } = {
      on: jest.fn(),
      subscribe: jest.fn(),
    };
    api.on.mockReturnValue(api);
    let joins = 0;
    api.subscribe.mockImplementation((cb?: (status: string) => void) => {
      joins += 1;
      cb?.(joins === 1 ? "TIMED_OUT" : "SUBSCRIBED");
      return api;
    });
    const channel = supabase.channel as jest.Mock;
    channel.mockClear();
    channel.mockImplementation(() => api);

    function Bags() {
      useBagTags("a1111111-1111-4111-8111-111111111111");
      return null;
    }
    const view = await render(<Bags />);
    await waitFor(() => expect(joins).toBe(2));
    expect(channel).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});
