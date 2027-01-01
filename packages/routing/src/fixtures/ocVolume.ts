/**
 * Fixture order volume by ZIP and hour. Counts are fixtures, not hosted orders.
 * The capacity simulator expands these rows onto ZIP fixture points.
 */
export interface CapacityVolumeRow {
  zip: string;
  hour: number;
  laundryPickups: number;
  laundryReturns: number;
  retailOrders: number;
  /** Total laundry bags in this ZIP-hour. Omitted means 1 bag per laundry order. */
  laundryBags?: number;
  /** Total retail parcels in this ZIP-hour. Omitted means 1 parcel per retail order. */
  retailParcels?: number;
}

export const OC_PILOT_VOLUME_DATE = "2026-12-28";

export function ocPilotVolume(): CapacityVolumeRow[] {
  return [
    { zip: "92612", hour: 9, laundryPickups: 2, laundryReturns: 0, retailOrders: 0, laundryBags: 2 },
    { zip: "92604", hour: 12, laundryPickups: 2, laundryReturns: 1, retailOrders: 0, laundryBags: 6 },
    { zip: "92660", hour: 15, laundryPickups: 1, laundryReturns: 0, retailOrders: 0, laundryBags: 2 },
    { zip: "92646", hour: 10, laundryPickups: 0, laundryReturns: 0, retailOrders: 1, retailParcels: 1 },
    { zip: "92614", hour: 8, laundryPickups: 0, laundryReturns: 2, retailOrders: 0, laundryBags: 4 },
  ];
}
