import { aboutLabel } from "@/staff/route/plan";

/** Past this, a countdown is just a big number. The clock time says it better. */
const COUNT_FROM = 90;

export interface Arrival {
  /** "12 min", "Any minute now", or "About 4:20 PM". */
  value: string;
  /** The clock time behind a countdown. */
  detail: string | null;
  counting: boolean;
}

/**
 * When the driver gets there, from the routing engine's drive times. Minutes count down only once they're
 * driving to this door and this phone is hearing from us. Null when the engine hasn't given a time.
 */
export function arrivalWords(etaMin: number | null, nowMin: number, driving: boolean): Arrival | null {
  if (etaMin === null) return null;
  const left = Math.ceil(etaMin - nowMin);
  if (!driving || left > COUNT_FROM) return { value: aboutLabel(etaMin), detail: null, counting: false };
  if (left <= 0) return { value: "Any minute now", detail: null, counting: true };
  return { value: `${left} min`, detail: `Around ${aboutLabel(etaMin).replace("About ", "")}`, counting: true };
}
