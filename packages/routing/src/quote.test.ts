import { describe, expect, it } from "vitest";
import { fallbackMatrix } from "./geo.ts";
import {
  livePickupEtaFromMatrix,
  missingPickupEta,
  nearestQuoteDrivers,
  quoteEtaSkipReason,
} from "./quote.ts";
import type { TravelMatrix } from "./types.ts";

const customer = { id: "customer", lat: 33.6502, lng: -117.8384 };
const near = { id: "near", lat: 33.651, lng: -117.839 };
const far = { id: "far", lat: 33.72, lng: -117.99 };

function mapboxMatrix(): TravelMatrix {
  return {
    ids: ["near", "far", "customer"],
    durationSec: [
      [0, 900, 180],
      [900, 0, 720],
      [180, 720, 0],
    ],
    distanceM: [
      [0, 12000, 900],
      [12000, 0, 8000],
      [900, 8000, 0],
    ],
    source: "mapbox",
  };
}

describe("live pickup ETA quote", () => {
  it("quotes Mapbox minutes from the soonest online driver", () => {
    const eta = livePickupEtaFromMatrix(mapboxMatrix(), "customer", ["near", "far"]);
    expect(eta).toEqual({
      pickupEtaMin: 3,
      pickupEtaSeconds: 180,
      pickupEtaMeters: 900,
      pickupEtaSource: "mapbox",
      pickupEtaReason: "mapbox",
      pickupEtaBasis: "nearest_online_driver",
    });
  });

  it("does not turn the fallback matrix into a customer ETA", () => {
    const fallback = fallbackMatrix([near, far, customer]);
    expect(fallback.source).toBe("fallback");
    expect(livePickupEtaFromMatrix(fallback, "customer", ["near", "far"])).toEqual(missingPickupEta("no_live_eta"));
  });

  it("leaves minutes null when Mapbox has no reachable driver", () => {
    const matrix = mapboxMatrix();
    matrix.durationSec[0]![2] = Number.NaN;
    matrix.durationSec[1]![2] = Number.NaN;
    expect(livePickupEtaFromMatrix(matrix, "customer", ["near", "far"]).pickupEtaMin).toBeNull();
  });

  it("ranks candidate drivers by straight line and never returns that rank as minutes", () => {
    const ranked = nearestQuoteDrivers(customer, [far, near], 1);
    expect(ranked.map((driver) => driver.id)).toEqual(["near"]);
  });

  it("skips Mapbox when the ZIP, pin, closed date, or hours cannot use a live ETA", () => {
    expect(quoteEtaSkipReason({ inPilotArea: false, hasPin: true, closedFor: null, onDemandReason: "area" })).toBe("area");
    expect(quoteEtaSkipReason({ inPilotArea: true, hasPin: false, closedFor: null, onDemandReason: "off" })).toBe("no_pin");
    expect(quoteEtaSkipReason({ inPilotArea: true, hasPin: true, closedFor: "Christmas Day", onDemandReason: "closed_date" })).toBe("closed_date");
    expect(quoteEtaSkipReason({ inPilotArea: true, hasPin: true, closedFor: null, onDemandReason: "hours" })).toBe("hours");
    expect(quoteEtaSkipReason({ inPilotArea: true, hasPin: true, closedFor: null, onDemandReason: "off" })).toBeNull();
  });
});
