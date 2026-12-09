import type { LaundryPreferences } from "@rapidual/shared";
import { bagTagId, type BagRow, type DispatchWorld, type StopRow } from "@rapidual/utils";
import { addDays, ocToday } from "@/lib/ocDate";

/** The driver the demo route is assigned to. Switching desks does not change this. */
export const DEMO_DRIVER_ID = "drv_marisol";

export const DEMO_DRIVERS = [
  { id: DEMO_DRIVER_ID, name: "Marisol R." },
  { id: "drv_sam", name: "Sam O." },
];

const PRIYA = "11111111-1111-4111-8111-111111111111";
const ALANA = "22222222-2222-4222-8222-222222222222";
const JORDAN = "33333333-3333-4333-8333-333333333333";
const CART = "44444444-4444-4444-8444-444444444444";
const DEVON = "55555555-5555-4555-8555-555555555555";

const prefs: LaundryPreferences = {
  detergent: "hypoallergenic",
  fold: "hang_dry",
  waterTemp: "warm",
  starchShirts: false,
  separateDelicates: true,
  notes: "Leave bins by the side gate.",
};

function bags(orderId: string, custody: BagRow["custody"], count: number): BagRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${orderId}-b${i + 1}`,
    orderId,
    tagId: bagTagId(orderId, i + 1),
    seq: i + 1,
    custody,
  }));
}

/**
 * A full Orange County day used when Supabase keys are absent.
 * Marisol already picked up Alana (those bags are waiting at WashHQ),
 * still has Priya's pickup, a Target store pickup, a drop-off, and Devon's return.
 * Jordan is unassigned so the admin desk has something to place.
 */
export function demoWorld(today = ocToday()): DispatchWorld {
  const tomorrow = addDays(today, 1);
  const stops: StopRow[] = [
    {
      id: "stop-alana-pu",
      serviceDate: today,
      seq: 1,
      kind: "laundry_pickup",
      status: "completed",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: ALANA,
      retailOrderId: null,
      customerName: "Alana T.",
      address: "2207 N Bristol St",
      lat: 33.7455,
      lng: -117.8677,
      expectedBagCount: 2,
      exception: null,
      scannedTags: [bagTagId(ALANA, 1), bagTagId(ALANA, 2)],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-alana-ret",
      serviceDate: tomorrow,
      seq: 1,
      kind: "laundry_return",
      status: "pending",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: ALANA,
      retailOrderId: null,
      customerName: "Alana T.",
      address: "2207 N Bristol St",
      lat: 33.7455,
      lng: -117.8677,
      expectedBagCount: 2,
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-priya",
      serviceDate: today,
      seq: 2,
      kind: "laundry_pickup",
      status: "pending",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: PRIYA,
      retailOrderId: null,
      customerName: "Priya S.",
      address: "612 N Flower St",
      lat: 33.7398,
      lng: -117.8423,
      expectedBagCount: 2,
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
      windowStart: "8:00 AM",
      windowEnd: "10:00 AM",
      preferences: prefs,
    },
    {
      id: "stop-target",
      serviceDate: today,
      seq: 3,
      kind: "retail_store_pickup",
      status: "pending",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: null,
      retailOrderId: CART,
      customerName: "Target",
      address: "2201 E 17th St",
      lat: 33.7209,
      lng: -117.8402,
      parcelCount: 2,
      partner: "Target",
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-drop",
      serviceDate: today,
      seq: 4,
      kind: "retail_dropoff",
      status: "pending",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: null,
      retailOrderId: CART,
      customerName: "Sam K.",
      address: "890 S Main St",
      lat: 33.7455,
      lng: -117.8482,
      parcelCount: 2,
      partner: "Target",
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-devon",
      serviceDate: today,
      seq: 5,
      kind: "laundry_return",
      status: "pending",
      assignedDriverId: DEMO_DRIVER_ID,
      orderId: DEVON,
      retailOrderId: null,
      customerName: "Devon M.",
      address: "318 W Walnut St",
      lat: 33.7512,
      lng: -117.8541,
      expectedBagCount: 1,
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-jordan-pu",
      serviceDate: today,
      seq: 1,
      kind: "laundry_pickup",
      status: "pending",
      assignedDriverId: null,
      orderId: JORDAN,
      retailOrderId: null,
      customerName: "Jordan P.",
      address: "1820 E Edinger Ave",
      lat: 33.736,
      lng: -117.85,
      expectedBagCount: 1,
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
    {
      id: "stop-jordan-ret",
      serviceDate: tomorrow,
      seq: 1,
      kind: "laundry_return",
      status: "pending",
      assignedDriverId: null,
      orderId: JORDAN,
      retailOrderId: null,
      customerName: "Jordan P.",
      address: "1820 E Edinger Ave",
      lat: 33.736,
      lng: -117.85,
      expectedBagCount: 1,
      exception: null,
      scannedTags: [],
      routeId: "oc-santaana-central",
    },
  ];

  return {
    stops,
    bags: [
      ...bags(ALANA, "picked_up", 2),
      ...bags(PRIYA, "tagged", 2),
      ...bags(DEVON, "ready", 1),
      ...bags(JORDAN, "tagged", 1),
    ],
  };
}
