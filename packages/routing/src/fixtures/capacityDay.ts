import { WASHHQ_PLACEHOLDER } from "../constants.ts";
import type { HeadHomeDriver } from "../headHome.ts";
import type { IdleDriver, ZipDemand } from "../idlePosition.ts";
import type { StoreSchedule } from "../coRoute.ts";
import type { RoutingStop, Vehicle } from "../types.ts";
import { ZIP_POINTS } from "./ocPilot.ts";

export const CAPACITY_DAY_DATE = "2026-12-28" as const;
export const CAPACITY_DAY_DEPOT = WASHHQ_PLACEHOLDER;

export const CAPACITY_DAY_VEHICLE: Vehicle = {
  bags: 40,
  parcels: 16,
  shiftStartMin: 8 * 60,
  shiftEndMin: 18 * 60,
  home: { lat: 33.6184, lng: -117.9002 },
};

export const CAPACITY_DAY_STORES: StoreSchedule[] = [
  {
    storeId: "store-westcliff",
    hours: [{ weekday: 1, opens: "10:00:00", closes: "18:00:00" }],
    closedDays: [],
    prepMinutes: 20,
  },
  {
    storeId: "store-east17",
    hours: [{ weekday: 1, opens: "09:00:00", closes: "17:30:00" }],
    closedDays: [],
    prepMinutes: 25,
  },
  {
    storeId: "store-longprep",
    hours: [{ weekday: 1, opens: "09:00:00", closes: "18:00:00" }],
    closedDays: [],
    prepMinutes: 180,
  },
];

function zip(code: string) {
  const found = ZIP_POINTS[code];
  if (!found) throw new Error(`no fixture for ${code}`);
  return found;
}

export const CAPACITY_DAY_DRIVERS: HeadHomeDriver[] = [
  {
    driverId: "drv-newport",
    vehicle: CAPACITY_DAY_VEHICLE,
    origin: { lat: 33.6248, lng: -117.9251 },
    home: { lat: 33.6184, lng: -117.9002 },
  },
  {
    driverId: "drv-hb",
    vehicle: { ...CAPACITY_DAY_VEHICLE, home: { lat: 33.6782, lng: -117.9904 } },
    origin: { lat: 33.7201, lng: -117.9902 },
    home: { lat: 33.6782, lng: -117.9904 },
  },
];

export function idleDriversFixture(): IdleDriver[] {
  return [
    { driverId: "idle-a", lat: WASHHQ_PLACEHOLDER.lat, lng: WASHHQ_PLACEHOLDER.lng },
    { driverId: "idle-b", lat: WASHHQ_PLACEHOLDER.lat, lng: WASHHQ_PLACEHOLDER.lng },
    { driverId: "idle-c", lat: WASHHQ_PLACEHOLDER.lat, lng: WASHHQ_PLACEHOLDER.lng },
  ];
}

/** Predicted next pickups across the 21 OC pilot ZIPs. Fixture counts, not hosted orders. */
export function idleDemandFixture(): ZipDemand[] {
  return Object.keys(ZIP_POINTS).sort().map((zipCode, index) => ({
    zip: zipCode,
    pickups: index % 5 === 0 ? 3 : index % 3 === 0 ? 2 : 1,
  }));
}

/**
 * Mixed capacity day: laundry, two single-store drops, one multi-store cart
 * whose slow store would miss the same-day SLA, a perishable parcel, and
 * last-window stops near driver homes. ZIP centroids, not booked orders.
 */
export function capacityDay(): {
  serviceDate: string;
  stops: RoutingStop[];
  stores: StoreSchedule[];
} {
  const hb = zip("92646");
  const irvine = zip("92614");
  const newport = zip("92660");
  const costa = zip("92627");
  const stops: RoutingStop[] = [
    {
      id: "ret-hb",
      kind: "laundry_return",
      lat: hb.lat,
      lng: hb.lng,
      units: 4,
      orderId: "ord-ret-hb",
      windowStartMin: 8 * 60,
      windowEndMin: 12 * 60,
      zip: "92646",
    },
    {
      id: "pu-irvine",
      kind: "laundry_pickup",
      lat: irvine.lat,
      lng: irvine.lng,
      units: 3,
      orderId: "ord-pu-irvine",
      windowStartMin: 14 * 60,
      windowEndMin: 17 * 60,
      zip: "92614",
    },
    {
      id: "store-westcliff",
      kind: "retail_store_pickup",
      lat: 33.6189,
      lng: -117.9284,
      units: 2,
      shopOrderId: "cart-multi",
      cartId: "cart-multi",
      storeId: "store-westcliff",
      packReadyMin: 10 * 60 + 20,
      confirmedAt: "2026-12-28T18:00:00.000Z",
      zip: "92660",
    },
    {
      id: "store-longprep",
      kind: "retail_store_pickup",
      lat: 33.6412,
      lng: -117.9181,
      units: 1,
      shopOrderId: "cart-multi",
      cartId: "cart-multi",
      storeId: "store-longprep",
      confirmedAt: "2026-12-28T21:30:00.000Z",
      perishable: true,
      zip: "92627",
    },
    {
      id: "drop-multi",
      kind: "retail_dropoff",
      lat: newport.lat,
      lng: newport.lng,
      units: 3,
      shopOrderId: "cart-multi",
      cartId: "cart-multi",
      windowEndMin: 16 * 60,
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
      packReadyMin: 9 * 60 + 25,
      fragile: true,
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
      zip: "92627",
    },
    {
      id: "drop-newport-late",
      kind: "laundry_return",
      lat: newport.lat + 0.003,
      lng: newport.lng + 0.002,
      units: 1,
      orderId: "ord-late-newport",
      windowStartMin: 17 * 60 + 30,
      windowEndMin: 18 * 60,
      zip: "92660",
    },
  ];
  return { serviceDate: CAPACITY_DAY_DATE, stops, stores: CAPACITY_DAY_STORES };
}
