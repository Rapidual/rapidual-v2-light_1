import { render, waitFor } from "@testing-library/react-native";
import { useTrackedOrder } from "@/hooks/useTrackedOrder";
import { supabase } from "@/lib/supabase";
import { SAMPLE_ORDER } from "@/mock/order";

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
});
