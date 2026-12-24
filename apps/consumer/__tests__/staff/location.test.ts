import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { setActiveRoutes, setNextStop, startBackgroundLocation, stopBackgroundLocation } from "../../src/staff/lib/location";
import { supabase } from "../../src/lib/supabase";

jest.mock("../../src/lib/realtime", () => ({ authorizeRealtime: async () => {} }));

// Registered when the module loads, before clearAllMocks runs.
const backgroundTask = (TaskManager.defineTask as jest.Mock).mock.calls[0]?.[1] as ((body: unknown) => Promise<void>) | undefined;

describe("go online location permission", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("stays offline when foreground location is denied", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false, status: "denied" });
    await expect(startBackgroundLocation(["route-1"])).resolves.toBe(false);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it("starts sharing when foreground location is allowed", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true, status: "granted" });
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(false);
    await expect(startBackgroundLocation(["route-1"])).resolves.toBe(true);
    expect(Location.requestBackgroundPermissionsAsync).toHaveBeenCalled();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalled();
  });

  it("stops sharing on the way back offline", async () => {
    (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValue(true);
    await stopBackgroundLocation();
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
  });
});

describe("background location", () => {
  const run = async (state: string) => {
    const { AppState } = jest.requireActual("react-native") as { AppState: { currentState: string } };
    const before = AppState.currentState;
    AppState.currentState = state;
    const task = backgroundTask;
    await task?.({ data: { locations: [{ coords: { latitude: 33.6189, longitude: -117.8735 } }] }, error: null });
    AppState.currentState = before;
  };

  it("sends the real fix with the time to the stop being driven to, and stays out of the way on screen", async () => {
    const send = jest.fn(async () => "ok");
    (supabase.channel as jest.Mock).mockImplementation(() => ({
      subscribe: (run_: (s: string) => void) => { run_("SUBSCRIBED"); },
      send,
    }));
    setActiveRoutes(["route-1"]);
    setNextStop({ orderId: "ord-1", lat: 33.6489, lng: -117.8735 });
    await run("active");
    expect(send).not.toHaveBeenCalled();
    await run("background");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      payload: { lat: 33.6189, lng: -117.8735, gps: true, nextOrderId: "ord-1", etaMinutes: 9 },
    }));
    setNextStop(null);
    await run("background");
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ payload: expect.objectContaining({ nextOrderId: null, etaMinutes: null }) }));
  });
});
