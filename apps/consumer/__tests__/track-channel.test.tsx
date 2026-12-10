import { render, waitFor } from "@testing-library/react-native";
import { useTrackedOrder } from "@/hooks/useTrackedOrder";
import { supabase } from "@/lib/supabase";
import { useBagTags } from "@/hooks/useBagTags";
import { SAMPLE_ORDER } from "@/mock/order";
import type { Order } from "@rapidual/shared";

function Probe() {
  useTrackedOrder(SAMPLE_ORDER);
  return null;
}

describe("private route channel", () => {
  it("subscribes with private: true and the current access token", async () => {
    const view = await render(<Probe />);
    await waitFor(() => expect(supabase.channel).toHaveBeenCalled());
    expect(supabase.realtime.setAuth).toHaveBeenCalled();
    expect(supabase.channel).toHaveBeenCalledWith(
      "route:oc-santaana-central",
      expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
    );
    view.unmount();
  });

  it("logs a channel failure once and does not retry in a loop", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const api: { on: jest.Mock; subscribe: jest.Mock; send: jest.Mock } = {
      on: jest.fn(),
      subscribe: jest.fn(),
      send: jest.fn(),
    };
    api.on.mockReturnValue(api);
    api.subscribe.mockImplementation((cb?: (status: string) => void) => {
      cb?.("TIMED_OUT");
      return api;
    });
    (supabase.channel as jest.Mock).mockImplementation(() => api);
    const subscribe = api.subscribe;

    const view = await render(<Probe />);
    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    view.unmount();
    warn.mockRestore();
  });

  it("subscribes to a saved order on a private order channel", async () => {
    const saved: Order = { ...SAMPLE_ORDER, id: "a1111111-1111-4111-8111-111111111111" };
    function Saved() {
      useTrackedOrder(saved);
      return null;
    }
    const view = await render(<Saved />);
    await waitFor(() =>
      expect(supabase.channel).toHaveBeenCalledWith(
        "order-a1111111-1111-4111-8111-111111111111",
        expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
      ),
    );
    expect(supabase.realtime.setAuth).toHaveBeenCalled();
    view.unmount();
  });
});

describe("private bags channel", () => {
  it("subscribes with private: true and the current access token", async () => {
    function Bags() {
      useBagTags("a1111111-1111-4111-8111-111111111111", 1);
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
});
