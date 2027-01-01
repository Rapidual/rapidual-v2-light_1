import { describe, expect, it } from "vitest";
import ambiguous from "./__fixtures__/mapbox-ambiguous.json";
import none from "./__fixtures__/mapbox-none.json";
import noPostcode from "./__fixtures__/mapbox-no-postcode.json";
import place from "./__fixtures__/mapbox-place.json";
import poBox from "./__fixtures__/mapbox-po-box.json";
import single from "./__fixtures__/mapbox-single.json";
import {
  geocodeResultFromFailure,
  geocodeResultFromHttp,
  isPoBox,
  parseGeocodeBody,
  pinIsFar,
} from "./geocode.ts";

describe("parseGeocodeBody", () => {
  it("accepts one street address with coordinates and a ZIP", () => {
    const result = parseGeocodeBody(single);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lat).toBe(33.6515);
    expect(result.lng).toBe(-117.7448);
    expect(result.zip).toBe("92618");
    expect(result.line1).toBe("200 Spectrum Center Dr");
    expect(result.city).toBe("Irvine");
    expect(result.state).toBe("CA");
  });

  it("returns not_found when there are no features", () => {
    expect(parseGeocodeBody(none)).toEqual({ ok: false, reason: "not_found" });
  });

  it("returns ambiguous candidates when streets resolve to different ZIPs", () => {
    const result = parseGeocodeBody(ambiguous);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== "ambiguous") return;
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates.map((item) => item.zip).sort()).toEqual(["92618", "92660"]);
  });

  it("rejects an address with no postcode", () => {
    expect(parseGeocodeBody(noPostcode)).toEqual({ ok: false, reason: "not_found" });
  });

  it("does not treat a city centroid as a rooftop", () => {
    expect(parseGeocodeBody(place)).toEqual({ ok: false, reason: "not_found" });
  });

  it("rejects PO boxes", () => {
    expect(isPoBox("PO Box 15")).toBe(true);
    expect(isPoBox("200 Spectrum Center Dr")).toBe(false);
    expect(parseGeocodeBody(poBox)).toEqual({ ok: false, reason: "not_found" });
  });

  it("parses a Mapbox Geocoding v6 feature", () => {
    const result = parseGeocodeBody({
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-117.8265, 33.6846] },
          properties: {
            feature_type: "address",
            name: "1 Main St",
            full_address: "1 Main St, Irvine, California 92612, United States",
            mapbox_id: "v6.1",
            coordinates: { longitude: -117.8265, latitude: 33.6846 },
            context: {
              address: { address_number: "1", street_name: "Main St" },
              postcode: { name: "92612-1234" },
              place: { name: "Irvine" },
              region: { region_code: "CA", name: "California" },
            },
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.zip).toBe("92612");
    expect(result.lat).toBe(33.6846);
    expect(result.lng).toBe(-117.8265);
  });
});

describe("geocode failures", () => {
  it("turns HTTP 429, 500, and timeouts into unavailable with no coordinates", () => {
    const poisoned = { features: [{ place_type: ["address"], center: [0, 0], address: "1", text: "Main", context: [{ id: "postcode.92618", text: "92618" }] }] };
    for (const status of [429, 500, 401, 408]) {
      const result = geocodeResultFromHttp(status, poisoned);
      expect(result).toEqual({ ok: false, reason: "unavailable" });
      expect("lat" in result).toBe(false);
    }
    expect(geocodeResultFromFailure("timeout")).toEqual({ ok: false, reason: "unavailable" });
    expect(geocodeResultFromFailure("network")).toEqual({ ok: false, reason: "unavailable" });
    expect(geocodeResultFromFailure("malformed")).toEqual({ ok: false, reason: "not_found" });
  });

  it("does not warn when the pin stays on the geocoded point", () => {
    const point = { lat: 33.6515, lng: -117.7448 };
    expect(pinIsFar(point, point)).toBe(false);
    expect(pinIsFar(point, { lat: 33.66, lng: -117.75 })).toBe(true);
  });
});
