import { fireEvent, render } from "@testing-library/react-native";
import { Linking } from "react-native";
import type { ManifestStop } from "@rapidual/shared";
import { optimizeManifest } from "@rapidual/logistics-engine";
import { FallbackManifestMap } from "../../src/staff/components/map/FallbackManifestMap";
import { fitSpan, hasCoords } from "../../src/staff/components/map/projection";
import { NavigateButton } from "../../src/staff/components/NavigateButton";
import { UNVERIFIED_LOCATION, UnverifiedLocation } from "../../src/staff/components/UnverifiedLocation";
import { liveStopPoint } from "../../src/staff/data/ops";

const MOCK_DEPOT = { lat: 33.73, lng: -117.87 };

function stop(over: Partial<ManifestStop> & Pick<ManifestStop, "id" | "address">): ManifestStop {
  return {
    seq: 1,
    kind: "laundry_pickup",
    customerName: "SYNTHETIC TEST DATA",
    lat: null,
    lng: null,
    status: "upcoming",
    ...over,
  };
}

describe("stops with no coordinates", () => {
  const located = stop({
    id: "geo",
    address: "10 Geocoded Ave",
    lat: 33.7,
    lng: -117.85,
    status: "active",
  });
  const bare = stop({ id: "bare", address: "1 Synthetic St", seq: 2 });
  const driver = { lat: 33.71, lng: -117.84 };

  it("shows the address and does not draw a pin", async () => {
    const view = await render(
      <FallbackManifestMap stops={[located, bare]} driver={driver} height={180} />,
    );
    expect(view.getByTestId("address-only-bare").props.children).toBe("1 Synthetic St");
    expect(view.getByTestId("map-pins").props.accessibilityLabel).toBe("geo");
    expect(view.queryByTestId("pin-bare")).toBeNull();
    expect(view.getByTestId("pin-geo")).toBeTruthy();
  });

  it("keeps a missing pin out of the map bounds", () => {
    const points = [located, bare, driver].filter(hasCoords);
    const span = fitSpan(points);
    expect(span).not.toBeNull();
    expect(span!.maxLat).toBeLessThan(MOCK_DEPOT.lat);
    expect(span!.minLng).toBeGreaterThan(-117.9);
    expect(points.some((p) => p.lat === MOCK_DEPOT.lat && p.lng === MOCK_DEPOT.lng)).toBe(false);
  });

  it("excludes the stop from distance and does not reorder the others", () => {
    const a = { id: "a", kind: "laundry_pickup" as const, lat: 33.75, lng: -117.85, units: 1 };
    const b = { id: "b", kind: "laundry_return" as const, lat: 33.74, lng: -117.86, units: 2 };
    const only = optimizeManifest({ depot: { lat: 33.7, lng: -117.8 }, stops: [a, b], vehicleCapacity: 24 });
    const withGap = optimizeManifest({
      depot: { lat: 33.7, lng: -117.8 },
      vehicleCapacity: 24,
      stops: [a, { id: "bare", kind: "laundry_pickup", lat: null, lng: null, units: 1 }, b],
    });
    expect(withGap.distanceMiles).toBe(only.distanceMiles);
    expect(withGap.sequence.filter((s) => s.id !== "bare").map((s) => s.id)).toEqual(only.sequence.map((s) => s.id));
    expect(withGap.sequence.at(-1)).toMatchObject({ id: "bare", lat: null, lng: null });
  });

  it("does not pin a legacy_default coordinate", () => {
    const legacy = stop({
      id: "legacy",
      address: "Old default pin",
      lat: MOCK_DEPOT.lat,
      lng: MOCK_DEPOT.lng,
      coordSource: "legacy_default",
    });
    expect(hasCoords(legacy)).toBe(false);
    expect([legacy, located].filter(hasCoords).map((s) => s.id)).toEqual(["geo"]);
  });

  it("still offers navigation by address", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const view = await render(<NavigateButton stop={bare} />);
    fireEvent.press(view.getByText("Navigate"));
    expect(openURL).toHaveBeenCalledTimes(1);
    const url = String(openURL.mock.calls[0]?.[0]);
    expect(url).toContain(encodeURIComponent("1 Synthetic St"));
    expect(url).not.toContain(String(MOCK_DEPOT.lat));
    expect(url).not.toContain(String(MOCK_DEPOT.lng));
    openURL.mockRestore();
  });

  it("flags a legacy_default stop and keeps the fake point out of the route", async () => {
    const point = liveStopPoint({ lat: MOCK_DEPOT.lat, lng: MOCK_DEPOT.lng, coord_source: "legacy_default" });
    expect(point).toEqual({ lat: null, lng: null });
    const legacy = stop({ id: "legacy", address: "Legacy Fallback Rd", ...point });
    const neighbor = stop({ id: "near", address: "10 Geocoded Ave", lat: 33.7, lng: -117.85, seq: 2 });

    const map = await render(
      <FallbackManifestMap stops={[legacy, neighbor]} driver={driver} height={180} />,
    );
    expect(map.getByTestId("map-pins").props.accessibilityLabel).toBe("near");
    expect(map.queryByTestId("pin-legacy")).toBeNull();
    expect(map.getByText("Legacy Fallback Rd")).toBeTruthy();

    const note = await render(<UnverifiedLocation stop={legacy} />);
    expect(note.getByText(UNVERIFIED_LOCATION)).toBeTruthy();
    const hidden = await render(<UnverifiedLocation stop={neighbor} />);
    expect(hidden.queryByText(UNVERIFIED_LOCATION)).toBeNull();

    const only = optimizeManifest({
      depot: { lat: 33.7, lng: -117.8 },
      vehicleCapacity: 24,
      stops: [{ id: "near", kind: "laundry_pickup", lat: 33.7, lng: -117.85, units: 1 }],
    });
    const withLegacy = optimizeManifest({
      depot: { lat: 33.7, lng: -117.8 },
      vehicleCapacity: 24,
      stops: [
        { id: "legacy", kind: "laundry_pickup", lat: point.lat, lng: point.lng, units: 1 },
        { id: "near", kind: "laundry_pickup", lat: 33.7, lng: -117.85, units: 1 },
      ],
    });
    expect(withLegacy.distanceMiles).toBe(only.distanceMiles);
    expect(withLegacy.sequence.some((s) => s.lat === MOCK_DEPOT.lat && s.lng === MOCK_DEPOT.lng)).toBe(false);

    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const nav = await render(<NavigateButton stop={{ ...point, address: "Legacy Fallback Rd" }} />);
    fireEvent.press(nav.getByText("Navigate"));
    const url = String(openURL.mock.calls[0]?.[0]);
    expect(url).toContain(encodeURIComponent("Legacy Fallback Rd"));
    expect(url).not.toContain(String(MOCK_DEPOT.lat));
    expect(url).not.toContain(String(MOCK_DEPOT.lng));
    openURL.mockRestore();
  });
});
