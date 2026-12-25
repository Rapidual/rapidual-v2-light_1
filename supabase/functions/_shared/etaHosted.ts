import {
  learnEtaModel,
  learnerReady,
  MIN_ETA_SAMPLES,
  todBucket,
  type EtaObservation,
  type RoutingStopKind,
} from "../../../packages/routing/src/index.ts";

type AdminClient = {
  from: (table: string) => any;
};

type HostedStop = {
  id: string;
  kind: string;
  service_date: string;
  assigned_driver_id: string | null;
  arrived_at: string | null;
  completed_at: string | null;
  zip: string | null;
};

function laMinutes(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

/** Completed stops that can be counted without a per-order lookup. ZIP lives on the stop. */
export async function countHostedArrivalSamples(admin: AdminClient): Promise<number> {
  const { count } = await admin
    .from("stops")
    .select("id", { count: "exact", head: true })
    .eq("status", "completed")
    .not("arrived_at", "is", null)
    .not("completed_at", "is", null)
    .not("zip", "is", null);
  return count ?? 0;
}

async function plannedByStop(admin: AdminClient, stopIds: string[]): Promise<Map<string, { etaMin: number; legSeconds: number | null }>> {
  const planned = new Map<string, { etaMin: number; legSeconds: number | null; seq: number }>();
  for (let index = 0; index < stopIds.length; index += 100) {
    const chunk = stopIds.slice(index, index + 100);
    const { data } = await admin
      .from("route_plan_stops")
      .select("stop_id,seq,eta_min,leg_seconds")
      .in("stop_id", chunk);
    for (const row of data ?? []) {
      if (!row.stop_id || row.eta_min == null) continue;
      const seq = Number(row.seq ?? 0);
      const prior = planned.get(row.stop_id as string);
      if (prior && prior.seq <= seq) continue;
      planned.set(row.stop_id as string, {
        etaMin: Number(row.eta_min),
        legSeconds: row.leg_seconds == null ? null : Number(row.leg_seconds),
        seq,
      });
    }
  }
  return planned;
}

/** One stops read, then batched planned-ETA reads. ZIP comes from stops.zip. */
export async function loadHostedEtaObservations(admin: AdminClient): Promise<EtaObservation[]> {
  const { data: stops } = await admin
    .from("stops")
    .select("id,kind,service_date,assigned_driver_id,arrived_at,completed_at,zip")
    .eq("status", "completed")
    .not("arrived_at", "is", null)
    .not("completed_at", "is", null)
    .not("zip", "is", null);
  const rows = (stops ?? []) as HostedStop[];
  const planned = await plannedByStop(admin, rows.map((stop) => stop.id));
  const observations: EtaObservation[] = [];
  for (const stop of rows) {
    if (!stop.zip || !stop.arrived_at || !stop.completed_at) continue;
    const plan = planned.get(stop.id);
    if (!plan) continue;
    const arrival = laMinutes(stop.arrived_at);
    const previous = rows
      .filter((other) => other.assigned_driver_id === stop.assigned_driver_id && other.service_date === stop.service_date && other.completed_at && other.id !== stop.id && laMinutes(other.completed_at) <= arrival)
      .sort((a, b) => laMinutes(b.completed_at!) - laMinutes(a.completed_at!))[0];
    const actualDriveMin = previous?.completed_at ? arrival - laMinutes(previous.completed_at) : null;
    observations.push({
      stopId: stop.id,
      kind: stop.kind as RoutingStopKind,
      zip: stop.zip,
      tod: todBucket(arrival),
      serviceDate: stop.service_date,
      plannedEtaMin: plan.etaMin,
      actualArrivalMin: arrival,
      actualCompleteMin: laMinutes(stop.completed_at),
      plannedServiceMin: 4,
      plannedDriveMin: plan.legSeconds == null ? null : plan.legSeconds / 60,
      actualDriveMin: actualDriveMin != null && actualDriveMin >= 0 ? actualDriveMin : null,
      source: "hosted",
    });
  }
  return observations;
}

export async function persistHostedEtaModel(admin: AdminClient, observations: EtaObservation[]): Promise<boolean> {
  if (!learnerReady(observations.length, MIN_ETA_SAMPLES)) return false;
  const model = learnEtaModel(observations);
  if (model.cells.length === 0) return false;
  await admin.from("routing_eta_samples").delete().eq("source", "hosted");
  const { error: sampleError } = await admin.from("routing_eta_samples").insert(observations.map((row) => ({
    stop_id: row.stopId,
    service_date: row.serviceDate,
    kind: row.kind,
    zip: row.zip,
    tod: row.tod,
    planned_eta_min: row.plannedEtaMin,
    actual_arrival_min: row.actualArrivalMin,
    actual_complete_min: row.actualCompleteMin,
    planned_service_min: row.plannedServiceMin,
    planned_drive_min: row.plannedDriveMin,
    actual_drive_min: row.actualDriveMin,
    source: row.source,
  })));
  if (sampleError) return false;
  await admin.from("routing_eta_model").delete().neq("kind", "");
  const { error: modelError } = await admin.from("routing_eta_model").insert(model.cells.map((cell) => ({
    kind: cell.kind,
    zip: cell.zip,
    tod: cell.tod,
    service_min: cell.serviceMin,
    drive_factor: cell.driveFactor,
    samples: cell.samples,
    source: model.source,
    updated_at: new Date().toISOString(),
  })));
  return !modelError;
}

export async function learnHostedEtaAfterArrival(admin: AdminClient): Promise<void> {
  const observations = await loadHostedEtaObservations(admin);
  await persistHostedEtaModel(admin, observations);
}

/** Keep the isolate alive after the arrival response so learning does not delay the tap. */
export function learnAfterResponse(task: Promise<void>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(task);
    return;
  }
  void task;
}
