import { DEFAULT_SERVICE_MINUTES } from "./constants.ts";
import type { RoutingStop, RoutingStopKind, TravelMatrix } from "./types.ts";

export type TodBucket = "morning" | "midday" | "afternoon" | "evening";
export type EtaSource = "hosted" | "fixture" | "default";

export interface EtaObservation {
  stopId: string;
  kind: RoutingStopKind;
  zip: string;
  tod: TodBucket;
  serviceDate: string;
  plannedEtaMin: number;
  actualArrivalMin: number | null;
  actualCompleteMin: number | null;
  plannedServiceMin: number;
  plannedDriveMin: number | null;
  actualDriveMin: number | null;
  source: "hosted" | "fixture";
}

export interface EtaCell {
  kind: RoutingStopKind;
  zip: string;
  tod: TodBucket;
  serviceMin: number;
  driveFactor: number;
  samples: number;
}

export interface EtaModel {
  source: EtaSource;
  sampleCount: number;
  cells: EtaCell[];
}

export interface EtaErrorDay {
  serviceDate: string;
  samples: number;
  meanAbsErrorMin: number;
  medianAbsErrorMin: number;
}

export interface EtaErrorReport {
  source: EtaSource;
  samples: number;
  meanAbsErrorMin: number | null;
  medianAbsErrorMin: number | null;
  byDay: EtaErrorDay[];
  gap: string | null;
}

export function todBucket(min: number): TodBucket {
  if (min < 11 * 60) return "morning";
  if (min < 14 * 60) return "midday";
  if (min < 18 * 60) return "afternoon";
  return "evening";
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function cellKey(kind: string, zip: string, tod: string): string {
  return `${kind}|${zip}|${tod}`;
}

/** Learn service minutes and a drive-time factor from completed stops. Empty input stays on the default clock. */
export function learnEtaModel(observations: EtaObservation[]): EtaModel {
  if (observations.length === 0) {
    return { source: "default", sampleCount: 0, cells: [] };
  }
  const groups = new Map<string, EtaObservation[]>();
  for (const row of observations) {
    const key = cellKey(row.kind, row.zip, row.tod);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const cells: EtaCell[] = [];
  for (const list of groups.values()) {
    const first = list[0]!;
    const services = list.flatMap((row) => {
      if (row.actualArrivalMin == null || row.actualCompleteMin == null) return [];
      const service = row.actualCompleteMin - row.actualArrivalMin;
      return service > 0 && service < 60 ? [service] : [];
    });
    const factors = list.flatMap((row) => {
      if (row.plannedDriveMin == null || row.actualDriveMin == null || row.plannedDriveMin <= 0) return [];
      return [row.actualDriveMin / row.plannedDriveMin];
    });
    cells.push({
      kind: first.kind,
      zip: first.zip,
      tod: first.tod,
      serviceMin: services.length ? Number(median(services).toFixed(2)) : DEFAULT_SERVICE_MINUTES,
      driveFactor: factors.length ? Number(median(factors).toFixed(3)) : 1,
      samples: list.length,
    });
  }
  cells.sort((a, b) => cellKey(a.kind, a.zip, a.tod).localeCompare(cellKey(b.kind, b.zip, b.tod)));
  const source = observations.every((row) => row.source === "hosted") ? "hosted" : "fixture";
  return { source, sampleCount: observations.length, cells };
}

export function serviceMinutesFor(stop: RoutingStop, model: EtaModel | null | undefined, atMin: number): number {
  if (stop.serviceMinutes != null) return stop.serviceMinutes;
  if (!model || !stop.zip) return DEFAULT_SERVICE_MINUTES;
  const tod = todBucket(atMin);
  const exact = model.cells.find((cell) => cell.kind === stop.kind && cell.zip === stop.zip && cell.tod === tod);
  if (exact) return exact.serviceMin;
  const kindZip = model.cells.filter((cell) => cell.kind === stop.kind && cell.zip === stop.zip);
  if (kindZip.length) return median(kindZip.map((cell) => cell.serviceMin));
  const kind = model.cells.filter((cell) => cell.kind === stop.kind);
  if (kind.length) return median(kind.map((cell) => cell.serviceMin));
  return DEFAULT_SERVICE_MINUTES;
}

export function applyServiceModel(stops: RoutingStop[], model: EtaModel | null | undefined): RoutingStop[] {
  if (!model || model.cells.length === 0) return stops;
  return stops.map((stop) => ({
    ...stop,
    serviceMinutes: serviceMinutesFor(stop, model, stop.windowStartMin ?? 8 * 60),
  }));
}

export function driveFactorFor(stop: RoutingStop, model: EtaModel | null | undefined, atMin: number): number {
  if (!model || !stop.zip) return 1;
  const tod = todBucket(atMin);
  const exact = model.cells.find((cell) => cell.kind === stop.kind && cell.zip === stop.zip && cell.tod === tod);
  if (exact) return exact.driveFactor;
  return 1;
}

/** Scale inbound legs by the learned factor for the destination stop. Depot legs stay unscaled. */
export function applyDriveModel(matrix: TravelMatrix, stops: RoutingStop[], model: EtaModel | null | undefined): TravelMatrix {
  if (!model || model.cells.length === 0) return matrix;
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  const durationSec = matrix.durationSec.map((row, i) => row.map((seconds, j) => {
    const dest = byId.get(matrix.ids[j]!);
    if (!dest) return seconds;
    const factor = driveFactorFor(dest, model, dest.windowStartMin ?? 8 * 60);
    return seconds * factor;
  }));
  return { ...matrix, durationSec };
}

export function etaErrorReport(observations: EtaObservation[], gap: string | null): EtaErrorReport {
  const errors = observations.flatMap((row) => {
    if (row.actualArrivalMin == null) return [];
    return [{ serviceDate: row.serviceDate, abs: Math.abs(row.actualArrivalMin - row.plannedEtaMin) }];
  });
  if (errors.length === 0) {
    return {
      source: observations[0]?.source ?? "default",
      samples: 0,
      meanAbsErrorMin: null,
      medianAbsErrorMin: null,
      byDay: [],
      gap: gap ?? "No completed stop has both a planned ETA and an arrival time.",
    };
  }
  const byDate = new Map<string, number[]>();
  for (const row of errors) {
    const list = byDate.get(row.serviceDate) ?? [];
    list.push(row.abs);
    byDate.set(row.serviceDate, list);
  }
  const byDay = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([serviceDate, values]) => ({
    serviceDate,
    samples: values.length,
    meanAbsErrorMin: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)),
    medianAbsErrorMin: Number(median(values).toFixed(2)),
  }));
  const all = errors.map((row) => row.abs);
  return {
    source: observations.every((row) => row.source === "hosted") ? "hosted" : "fixture",
    samples: all.length,
    meanAbsErrorMin: Number((all.reduce((sum, value) => sum + value, 0) / all.length).toFixed(2)),
    medianAbsErrorMin: Number(median(all).toFixed(2)),
    byDay,
    gap,
  };
}

/**
 * Labeled fixture observations for the learner tests.
 * These are not completed customer stops. Real rows were not readable in this environment.
 */
export function fixtureEtaObservations(): EtaObservation[] {
  return [
    {
      stopId: "fix-pu-1",
      kind: "laundry_pickup",
      zip: "92614",
      tod: "midday",
      serviceDate: "2026-12-28",
      plannedEtaMin: 12 * 60,
      actualArrivalMin: 12 * 60 + 6,
      actualCompleteMin: 12 * 60 + 12,
      plannedServiceMin: 4,
      plannedDriveMin: 10,
      actualDriveMin: 12,
      source: "fixture",
    },
    {
      stopId: "fix-pu-2",
      kind: "laundry_pickup",
      zip: "92614",
      tod: "midday",
      serviceDate: "2026-12-29",
      plannedEtaMin: 12 * 60 + 10,
      actualArrivalMin: 12 * 60 + 14,
      actualCompleteMin: 12 * 60 + 20,
      plannedServiceMin: 4,
      plannedDriveMin: 10,
      actualDriveMin: 11,
      source: "fixture",
    },
    {
      stopId: "fix-ret-1",
      kind: "laundry_return",
      zip: "92660",
      tod: "morning",
      serviceDate: "2026-12-28",
      plannedEtaMin: 9 * 60,
      actualArrivalMin: 9 * 60 + 2,
      actualCompleteMin: 9 * 60 + 5,
      plannedServiceMin: 4,
      plannedDriveMin: 8,
      actualDriveMin: 8,
      source: "fixture",
    },
  ];
}
