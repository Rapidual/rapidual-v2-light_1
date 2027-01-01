import { FALLBACK_SPEED_MPH, METERS_PER_MILE, ROAD_FACTOR } from "./constants.ts";
import type { LatLng, TravelMatrix } from "./types.ts";

export function milesBetween(a: LatLng, b: LatLng): number {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return R * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function fallbackLeg(a: LatLng, b: LatLng): { meters: number; seconds: number } {
  const miles = milesBetween(a, b) * ROAD_FACTOR;
  return {
    meters: miles * METERS_PER_MILE,
    seconds: (miles / FALLBACK_SPEED_MPH) * 3600,
  };
}

export function fallbackMatrix(points: { id: string; lat: number; lng: number }[]): TravelMatrix {
  const n = points.length;
  const durationSec: number[][] = [];
  const distanceM: number[][] = [];
  for (let i = 0; i < n; i++) {
    durationSec[i] = [];
    distanceM[i] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) {
        durationSec[i]![j] = 0;
        distanceM[i]![j] = 0;
      } else {
        const leg = fallbackLeg(points[i]!, points[j]!);
        durationSec[i]![j] = leg.seconds;
        distanceM[i]![j] = leg.meters;
      }
    }
  }
  return { ids: points.map((p) => p.id), durationSec, distanceM, source: "fallback" };
}

export function indexOf(matrix: TravelMatrix, id: string): number {
  const i = matrix.ids.indexOf(id);
  if (i < 0) throw new Error(`matrix missing ${id}`);
  return i;
}

export function leg(
  matrix: TravelMatrix,
  fromId: string,
  toId: string,
): { meters: number; seconds: number } {
  const i = indexOf(matrix, fromId);
  const j = indexOf(matrix, toId);
  return { meters: matrix.distanceM[i]![j]!, seconds: matrix.durationSec[i]![j]! };
}
