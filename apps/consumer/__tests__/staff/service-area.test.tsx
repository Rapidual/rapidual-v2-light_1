import { fireEvent, render } from "@testing-library/react-native";
import { Linking } from "react-native";
import type { ManifestStop } from "@rapidual/shared";
import { optimizeManifest } from "@rapidual/logistics-engine";
import { FallbackManifestMap } from "../../src/staff/components/map/FallbackManifestMap";
import { fitSpan, hasCoords, mapFramePoints } from "../../src/staff/components/map/projection";
import { driverServiceArea } from "../../src/staff/lib/serviceArea";
import { NavigateButton } from "../../src/staff/components/NavigateButton";
import { OUTSIDE_SERVICE_AREA, UNVERIFIED_LOCATION, UnverifiedLocation } from "../../src/staff/components/UnverifiedLocation";

/**
 * Los Angeles County internal point, TIGER/Line 2026 GEOID 06037.
 * Irvine 92618 internal point, Census 2026 Gazetteer ZCTA.
 * Both cited on OC_SERVICE_AREA_BBOX / the engine service-area test.
 */
const LOS_ANGELES = { lat: 34.1963983, lng: -118.2618616 };
const IRVINE = { lat: 33.667307, lng: -117.73358 };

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

describe("stops outside Orange County", () => {
  const outside = stop({
    id: "la",
    address: "1 Synthetic Los Angeles Ave",
    lat: LOS_ANGELES.lat,
    lng: LOS_ANGELES.lng,
    seq: 2,
  });
  const inside = stop({
    id: "92618",
    address: "1 Synthetic Irvine Ave",
    lat: IRVINE.lat,
    lng: IRVINE.lng,
    status: "active",
  });

  it("flags the stop, leaves it off the map, and navigates by address", async () => {
    expect(hasCoords(outside)).toBe(false);
    expect(hasCoords(inside)).toBe(true);

    const note = await render(<UnverifiedLocation stop={outside} />);
    expect(note.getByText(OUTSIDE_SERVICE_AREA)).toBeTruthy();
    const hidden = await render(<UnverifiedLocation stop={inside} />);
    expect(hidden.queryByText(UNVERIFIED_LOCATION)).toBeNull();

    const map = await render(
      <FallbackManifestMap stops={[outside, inside]} driver={IRVINE} height={180} />,
    );
    expect(map.getByTestId("map-pins").props.accessibilityLabel).toBe("92618");
    expect(map.queryByTestId("pin-la")).toBeNull();
    expect(map.getByTestId("address-only-la").props.children).toBe("1 Synthetic Los Angeles Ave");

    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const nav = await render(<NavigateButton stop={outside} />);
    fireEvent.press(nav.getByText("Navigate"));
    const url = String(openURL.mock.calls[0]?.[0]);
    expect(url).toContain(encodeURIComponent("1 Synthetic Los Angeles Ave"));
    expect(url).not.toContain(String(LOS_ANGELES.lat));
    expect(url).not.toContain(String(LOS_ANGELES.lng));
    openURL.mockRestore();
  });

  it("leaves the stop out of the sequence and out of the mileage", () => {
    const irvine = { id: "92618", kind: "laundry_pickup" as const, lat: IRVINE.lat, lng: IRVINE.lng, units: 1 };
    const la = { id: "la", kind: "laundry_pickup" as const, lat: LOS_ANGELES.lat, lng: LOS_ANGELES.lng, units: 4 };
    const only = optimizeManifest({ depot: IRVINE, stops: [irvine] });
    const route = optimizeManifest({ depot: IRVINE, stops: [la, irvine] });
    expect(route.excluded).toEqual([
      expect.objectContaining({ id: "la", eta: null, reason: "outside_service_area" }),
    ]);
    expect(route.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(route.distanceMiles).toBe(only.distanceMiles);
    expect(route.durationMinutes).toBe(only.durationMinutes);
    expect(route.feasible).toBe(true);
    expect(route.violations).toEqual([
      expect.objectContaining({
        code: "outside_service_area",
        severity: "warning",
        stopId: "la",
        lat: LOS_ANGELES.lat,
        lng: LOS_ANGELES.lng,
      }),
    ]);
  });

  it("reports a dropped depot as unmeasured miles, not zero", () => {
    const dropped = optimizeManifest({
      depot: LOS_ANGELES,
      stops: [{ id: "92618", kind: "laundry_pickup", lat: IRVINE.lat, lng: IRVINE.lng, units: 1 }],
    });
    expect(dropped.depot).toBeNull();
    expect(dropped.depotLegsUnmeasured).toBe(true);
    expect(dropped.distanceMiles).toBeNull();
    expect(dropped.durationMinutes).toBeNull();
  });

  it("uses one service-area value for pins and for the optimizer", () => {
    const area = driverServiceArea();
    expect(area).toEqual({ minLat: 33.333992, maxLat: 33.947636, minLng: -118.147806, maxLng: -117.412987 });
    expect(hasCoords({ lat: 33.7, lng: -117.85 })).toBe(true);
    const outside = { lat: area.maxLat + 0.05, lng: (area.minLng + area.maxLng) / 2 };
    expect(hasCoords({ lat: IRVINE.lat, lng: IRVINE.lng })).toBe(true);
    expect(hasCoords({ lat: outside.lat, lng: outside.lng })).toBe(false);
    const route = optimizeManifest({
      serviceArea: area,
      depot: IRVINE,
      stops: [{ id: "out", kind: "laundry_pickup", lat: outside.lat, lng: outside.lng, units: 1 }],
    });
    expect(route.sequence).toEqual([]);
    expect(hasCoords({ lat: outside.lat, lng: outside.lng })).toBe(false);
  });

  it("keeps an outside or invalid GPS fix out of the fallback map", async () => {
    const inside = stop({ id: "92618", address: "1 Synthetic Irvine Ave", lat: IRVINE.lat, lng: IRVINE.lng });
    const pins = (points: { lat: number; lng: number }[]) => points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const stopsOnly = mapFramePoints([inside], LOS_ANGELES);
    expect(pins(stopsOnly)).toEqual([{ lat: IRVINE.lat, lng: IRVINE.lng }]);
    expect(fitSpan(stopsOnly)).toEqual(fitSpan(mapFramePoints([inside], { lat: 0, lng: 0 })));
    expect(pins(mapFramePoints([inside], IRVINE))).toEqual([
      { lat: IRVINE.lat, lng: IRVINE.lng },
      IRVINE,
    ]);
    const bad = await render(<FallbackManifestMap stops={[inside]} driver={LOS_ANGELES} height={180} />);
    expect(bad.queryByTestId("driver-pin")).toBeNull();
    expect(bad.getByTestId("pin-92618")).toBeTruthy();
    const good = await render(<FallbackManifestMap stops={[inside]} driver={IRVINE} height={180} />);
    expect(good.getByTestId("driver-pin")).toBeTruthy();
  });

  it("shows a different message for a missing pin and an outside pin", async () => {
    const missing = await render(<UnverifiedLocation stop={stop({ id: "bare", address: "1 Synthetic St" })} />);
    expect(missing.getByText(UNVERIFIED_LOCATION)).toBeTruthy();
    expect(missing.queryByText(OUTSIDE_SERVICE_AREA)).toBeNull();

    const legacy = await render(
      <UnverifiedLocation stop={stop({ id: "old", address: "Old pin", lat: IRVINE.lat, lng: IRVINE.lng, coordSource: "legacy_default" })} />,
    );
    expect(legacy.getByText(UNVERIFIED_LOCATION)).toBeTruthy();

    const outsideNote = await render(<UnverifiedLocation stop={outside} />);
    expect(outsideNote.getByText(OUTSIDE_SERVICE_AREA)).toBeTruthy();
    expect(outsideNote.queryByText(UNVERIFIED_LOCATION)).toBeNull();
  });
});
