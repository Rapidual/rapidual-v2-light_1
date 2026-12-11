import { fireEvent, render } from "@testing-library/react-native";
import { Linking } from "react-native";
import type { ManifestStop } from "@rapidual/shared";
import { optimizeManifest } from "@rapidual/logistics-engine";
import { FallbackManifestMap } from "../src/components/map/FallbackManifestMap";
import { hasCoords } from "../src/components/map/projection";
import { NavigateButton } from "../src/components/NavigateButton";
import { UNVERIFIED_LOCATION, UnverifiedLocation } from "../src/components/UnverifiedLocation";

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
    expect(note.getByText(UNVERIFIED_LOCATION)).toBeTruthy();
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
    expect(route.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(route.distanceMiles).toBe(only.distanceMiles);
    expect(route.durationMinutes).toBe(only.durationMinutes);
    expect(route.violations).toEqual([
      expect.objectContaining({ code: "outside_service_area", stopId: "la", lat: LOS_ANGELES.lat, lng: LOS_ANGELES.lng }),
    ]);
  });
});
