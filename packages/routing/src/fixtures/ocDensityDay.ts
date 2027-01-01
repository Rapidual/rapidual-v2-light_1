import { PILOT_DEPOT, PILOT_STORE, PILOT_VEHICLE, ZIP_POINTS } from "./ocPilot.ts";
import type { RoutingStop, Vehicle } from "../types.ts";

export const OC_DENSITY_DATE = "2026-12-28";

export interface DensityIncoming {
  stop: RoutingStop;
  requestedStartMin: number;
  requestedEndMin: number;
  revenueCents: number;
}

export interface OcDensityDay {
  serviceDate: string;
  depot: typeof PILOT_DEPOT;
  vehicle: Vehicle;
  /** Stops already on the driver-day, with the windows the route already promised. */
  committed: RoutingStop[];
  /** Flexible orders whose requested windows miss the nearby route. */
  incoming: DensityIncoming[];
}

function point(zip: string) {
  const found = ZIP_POINTS[zip];
  if (!found) throw new Error(`no fixture for ${zip}`);
  return found;
}

function laundry(
  id: string,
  zip: string,
  windowStartMin: number,
  windowEndMin: number,
  seq: number,
): RoutingStop {
  const here = point(zip);
  return {
    id,
    kind: "laundry_pickup",
    lat: here.lat,
    lng: here.lng,
    units: 2,
    orderId: `ord-${id}`,
    windowStartMin,
    windowEndMin,
    seq,
    zip,
  };
}

/** Fixture laundry revenue for 2 bags on the public ladder: $6.50 × 2. */
const LAUNDRY_2_BAG_CENTS = 1300;
/** Fixture store delivery fee. Merchandise is not route revenue. */
const RETAIL_DELIVERY_CENTS = 499;

/**
 * Orange County density fixture, Monday 2026-12-28.
 * One driver already covers Irvine in the morning, Newport midday, and
 * Huntington Beach in the afternoon. Incoming orders request the wrong city
 * window, so a baseline day deadheads back. ZIP centroids, not booked orders.
 */
export function ocDensityDay(): OcDensityDay {
  const committed: RoutingStop[] = [
    laundry("c-92612", "92612", 8 * 60, 11 * 60, 1),
    laundry("c-92604", "92604", 8 * 60, 11 * 60, 2),
    laundry("c-92618", "92618", 8 * 60, 11 * 60, 3),
    laundry("c-92660", "92660", 11 * 60, 14 * 60, 4),
    laundry("c-92663", "92663", 11 * 60, 14 * 60, 5),
    laundry("c-92625", "92625", 11 * 60, 14 * 60, 6),
    laundry("c-92646", "92646", 14 * 60, 18 * 60, 7),
    laundry("c-92647", "92647", 14 * 60, 18 * 60, 8),
  ];

  const incoming: DensityIncoming[] = [
    {
      stop: laundry("in-92614", "92614", 15 * 60, 15 * 60 + 20, 20),
      requestedStartMin: 15 * 60,
      requestedEndMin: 15 * 60 + 20,
      revenueCents: LAUNDRY_2_BAG_CENTS,
    },
    {
      stop: laundry("in-92606", "92606", 14 * 60 + 40, 15 * 60, 21),
      requestedStartMin: 14 * 60 + 40,
      requestedEndMin: 15 * 60,
      revenueCents: LAUNDRY_2_BAG_CENTS,
    },
    {
      stop: laundry("in-92661", "92661", 8 * 60 + 20, 8 * 60 + 40, 22),
      requestedStartMin: 8 * 60 + 20,
      requestedEndMin: 8 * 60 + 40,
      revenueCents: LAUNDRY_2_BAG_CENTS,
    },
    {
      stop: laundry("in-92662", "92662", 9 * 60, 9 * 60 + 20, 23),
      requestedStartMin: 9 * 60,
      requestedEndMin: 9 * 60 + 20,
      revenueCents: LAUNDRY_2_BAG_CENTS,
    },
    {
      stop: laundry("in-92648", "92648", 8 * 60 + 40, 9 * 60, 24),
      requestedStartMin: 8 * 60 + 40,
      requestedEndMin: 9 * 60,
      revenueCents: LAUNDRY_2_BAG_CENTS,
    },
    {
      stop: {
        id: "in-store-92649",
        kind: "retail_store_pickup",
        lat: PILOT_STORE.lat,
        lng: PILOT_STORE.lng,
        units: 1,
        retailOrderId: "retail-in-92649",
        retailerId: "target",
        windowStartMin: 9 * 60,
        windowEndMin: 17 * 60,
        seq: 25,
        zip: "92649",
      },
      requestedStartMin: 9 * 60,
      requestedEndMin: 17 * 60,
      revenueCents: 0,
    },
    {
      stop: {
        id: "in-drop-92649",
        kind: "retail_dropoff",
        lat: point("92649").lat,
        lng: point("92649").lng,
        units: 1,
        retailOrderId: "retail-in-92649",
        windowStartMin: 8 * 60 + 20,
        windowEndMin: 8 * 60 + 50,
        seq: 26,
        zip: "92649",
      },
      requestedStartMin: 8 * 60 + 20,
      requestedEndMin: 8 * 60 + 50,
      revenueCents: RETAIL_DELIVERY_CENTS,
    },
  ];

  return {
    serviceDate: OC_DENSITY_DATE,
    depot: PILOT_DEPOT,
    vehicle: PILOT_VEHICLE,
    committed,
    incoming,
  };
}

export function densityIncomingStops(day: OcDensityDay = ocDensityDay()): RoutingStop[] {
  return day.incoming.map((row) => ({
    ...row.stop,
    windowStartMin: row.requestedStartMin,
    windowEndMin: row.requestedEndMin,
  }));
}

export function densityBaselineStops(day: OcDensityDay = ocDensityDay()): RoutingStop[] {
  return [...day.committed, ...densityIncomingStops(day)];
}
