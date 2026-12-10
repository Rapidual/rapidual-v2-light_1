import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as TaskManager from "expo-task-manager";
import type { DriverLocationPayload } from "@rapidual/shared";
import { useDriverBroadcast } from "@/lib/broadcast";
import { LOCATION_TASK, setActiveRoutes } from "@/lib/location";
import { supabase } from "@/lib/supabase";

interface FakeChannel {
  subscribe: jest.Mock;
  send: jest.Mock;
}

function installChannel(status: "SUBSCRIBED" | "CHANNEL_ERROR"): FakeChannel {
  const channel = {} as FakeChannel;
  channel.send = jest.fn().mockResolvedValue("ok");
  channel.subscribe = jest.fn((cb?: (next: string) => void) => {
    cb?.(status);
    return channel;
  });
  (supabase.channel as jest.Mock).mockImplementation(() => channel);
  return channel;
}

const task = (TaskManager.defineTask as jest.Mock).mock.calls.find(
  (call) => call[0] === LOCATION_TASK,
)?.[1] as (body: {
  data?: { locations?: { coords: { latitude: number; longitude: number } }[] };
  error: Error | null;
}) => Promise<void>;

const here: DriverLocationPayload = { lat: 33.75, lng: -117.87, etaMinutes: 6 };

describe("driver broadcast join guard", () => {
  beforeEach(() => {
    (supabase.channel as jest.Mock).mockReset();
    setActiveRoutes([]);
  });

  it("after CHANNEL_ERROR a payload change sends nothing", async () => {
    const { send } = installChannel("CHANNEL_ERROR");
    const view = await renderHook(
      ({ payload }: { payload: DriverLocationPayload }) => useDriverBroadcast(["r1"], payload),
      { initialProps: { payload: here } },
    );
    await waitFor(() => expect(supabase.channel).toHaveBeenCalled());
    expect(send).not.toHaveBeenCalled();

    await view.rerender({ payload: { ...here, lat: 34.1 } });
    await act(async () => {
      await Promise.resolve();
    });
    expect(send).not.toHaveBeenCalled();
    expect(supabase.channel).toHaveBeenCalledWith(
      "route:r1",
      expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
    );
  });

  it("after SUBSCRIBED sends the current payload exactly once", async () => {
    const { send } = installChannel("SUBSCRIBED");
    await renderHook(() => useDriverBroadcast(["r1"], here));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({
      type: "broadcast",
      event: "driver_location",
      payload: here,
    });
  });

  it("background location sends nothing after CHANNEL_ERROR", async () => {
    const { send } = installChannel("CHANNEL_ERROR");
    setActiveRoutes(["r1"]);
    await task({
      data: { locations: [{ coords: { latitude: 33.75, longitude: -117.87 } }] },
      error: null,
    });
    expect(send).not.toHaveBeenCalled();
    expect(supabase.channel).toHaveBeenCalledWith(
      "route:r1",
      expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
    );
  });

  it("background location sends exactly once after SUBSCRIBED", async () => {
    const { send } = installChannel("SUBSCRIBED");
    setActiveRoutes(["r1"]);
    await task({
      data: { locations: [{ coords: { latitude: 33.75, longitude: -117.87 } }] },
      error: null,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      type: "broadcast",
      event: "driver_location",
      payload: { lat: 33.75, lng: -117.87, etaMinutes: 0 },
    });
  });
});
