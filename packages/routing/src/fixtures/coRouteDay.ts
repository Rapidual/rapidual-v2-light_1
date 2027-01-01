import { WASHHQ_PLACEHOLDER } from "../constants.ts";
import type { RoutingStop, Vehicle } from "../types.ts";
import type { StoreSchedule } from "../coRoute.ts";
import { ZIP_POINTS } from "./ocPilot.ts";

export const CO_ROUTE_DATE = "2026-12-28" as const;
export const CO_ROUTE_DEPOT = WASHHQ_PLACEHOLDER;

export const CO_ROUTE_VEHICLE: Vehicle = {
  bags: 40,
  parcels: 16,
  shiftStartMin: 8 * 60,
  shiftEndMin: 18 * 60,
};

/** Fixture stores. Hours and pack-ready times are part of the benchmark, not hosted bookings. */
export const CO_ROUTE_STORES: StoreSchedule[] = [
  {
    storeId: "store-westcliff",
    hours: [{ weekday: 1, opens: "10:00:00", closes: "18:00:00" }],
    closedDays: [],
  },
  {
    storeId: "store-east17",
    hours: [{ weekday: 1, opens: "09:00:00", closes: "17:30:00" }],
    closedDays: [],
  },
];

function zip(code: string) {
  const found = ZIP_POINTS[code];
  if (!found) throw new Error(`no fixture for ${code}`);
  return found;
}

/**
 * Mixed same-day driver-day: laundry west of WashHQ, marketplace stores east,
 * returns that start on the van, and a mid-day hub unload when bags fill the van.
 * ZIP centroids and fixture store points, not booked orders.
 */
export function coRouteDay(): {
  serviceDate: string;
  stops: RoutingStop[];
  stores: StoreSchedule[];
} {
  const hb = zip("92646");
  const hb2 = zip("92647");
  const hb3 = zip("92648");
  const irvine = zip("92614");
  const newport = zip("92660");
  const costa = zip("92627");
  const stops: RoutingStop[] = [
    {
      id: "ret-hb-1",
      kind: "laundry_return",
      lat: hb.lat,
      lng: hb.lng,
      units: 4,
      orderId: "ord-ret-hb-1",
      windowStartMin: 8 * 60,
      windowEndMin: 12 * 60,
      seq: 1,
      zip: "92646",
    },
    {
      id: "ret-hb-2",
      kind: "laundry_return",
      lat: hb2.lat,
      lng: hb2.lng,
      units: 4,
      orderId: "ord-ret-hb-2",
      windowStartMin: 8 * 60,
      windowEndMin: 12 * 60,
      seq: 2,
      zip: "92647",
    },
    {
      id: "pu-hb",
      kind: "laundry_pickup",
      lat: hb3.lat + 0.002,
      lng: hb3.lng - 0.002,
      units: 6,
      orderId: "ord-pu-hb",
      windowStartMin: 11 * 60,
      windowEndMin: 14 * 60,
      seq: 3,
      zip: "92648",
    },
    {
      id: "pu-irvine",
      kind: "laundry_pickup",
      lat: irvine.lat,
      lng: irvine.lng,
      units: 4,
      orderId: "ord-pu-irvine",
      windowStartMin: 14 * 60,
      windowEndMin: 17 * 60,
      seq: 4,
      zip: "92614",
    },
    {
      id: "ret-newport",
      kind: "laundry_return",
      lat: newport.lat,
      lng: newport.lng,
      units: 3,
      orderId: "ord-ret-newport",
      windowStartMin: 8 * 60,
      windowEndMin: 12 * 60,
      seq: 5,
      zip: "92660",
    },
    {
      id: "store-westcliff",
      kind: "retail_store_pickup",
      lat: 33.6189,
      lng: -117.9284,
      units: 2,
      shopOrderId: "shop-westcliff",
      storeId: "store-westcliff",
      packReadyMin: 10 * 60 + 30,
      seq: 6,
      zip: "92660",
    },
    {
      id: "drop-westcliff",
      kind: "retail_dropoff",
      lat: newport.lat + 0.004,
      lng: newport.lng + 0.003,
      units: 2,
      shopOrderId: "shop-westcliff",
      windowEndMin: 18 * 60,
      seq: 7,
      zip: "92660",
    },
    {
      id: "store-east17",
      kind: "retail_store_pickup",
      lat: 33.6412,
      lng: -117.9181,
      units: 1,
      shopOrderId: "shop-east17",
      storeId: "store-east17",
      packReadyMin: 9 * 60 + 45,
      seq: 8,
      zip: "92627",
    },
    {
      id: "drop-east17",
      kind: "retail_dropoff",
      lat: costa.lat,
      lng: costa.lng,
      units: 1,
      shopOrderId: "shop-east17",
      windowEndMin: 18 * 60,
      seq: 9,
      zip: "92627",
    },
    {
      id: "pu-costa",
      kind: "laundry_pickup",
      lat: costa.lat + 0.003,
      lng: costa.lng - 0.002,
      units: 3,
      orderId: "ord-pu-costa",
      windowStartMin: 11 * 60,
      windowEndMin: 15 * 60,
      seq: 10,
      zip: "92627",
    },
  ];
  return { serviceDate: CO_ROUTE_DATE, stops, stores: CO_ROUTE_STORES };
}
