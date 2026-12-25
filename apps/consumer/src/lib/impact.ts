import type { ImpactSnapshot } from "@/data/repo";

/**
 * Miles and CO₂ from a route that was really measured, or null. The server answers 0 when
 * there is nothing to measure yet, and that isn't a result. WashHQ's address has to be the
 * real one too: every mile starts and ends there.
 */
export function measuredMiles(s: ImpactSnapshot): { miles: number; co2Kg: number | null } | null {
  if (!s.depotConfigured || s.dualDays === 0 || s.milesSaved === null || s.milesSaved <= 0) return null;
  return { miles: s.milesSaved, co2Kg: s.co2Kg !== null && s.co2Kg > 0 ? s.co2Kg : null };
}
