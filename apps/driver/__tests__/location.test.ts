import * as Location from "expo-location";
import { startBackgroundLocation, stopBackgroundLocation } from "../src/lib/location";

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
