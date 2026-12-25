import {
  defaultMapboxResilience,
  fallbackMatrix,
  MAPBOX_CIRCUIT_TRIP_AFTER,
  MAPBOX_MATRIX_CACHE_HOURS,
  MAPBOX_MATRIX_CALLS_PER_REQUEST,
  MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP,
  mapboxFallbackSwitchOn,
  matrixCacheKey,
  matrixElements,
  matrixOrFallback,
  ROUTING_MAPBOX_FALLBACK_ENV,
  type TravelMatrix,
} from "../../../packages/routing/src/index.ts";

/** Runtime shape only. A structural Supabase client type makes deno check recurse. */
interface MatrixClient {
  // deno-lint-ignore no-explicit-any
  from: (table: string) => any;
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

function pacificMonth(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return `${year}-${month}`;
}

function asMatrix(row: Record<string, unknown>, points: { id: string }[]): TravelMatrix | null {
  if (!Array.isArray(row.duration_sec) || !Array.isArray(row.distance_m)) return null;
  if (row.duration_sec.length !== points.length || row.distance_m.length !== points.length) return null;
  return {
    ids: points.map((point) => point.id),
    durationSec: row.duration_sec as number[][],
    distanceM: row.distance_m as number[][],
    source: "mapbox",
  };
}

async function alert(client: MatrixClient, message: string): Promise<void> {
  await client.rpc("record_open_backend_error", {
    p_source: "routing-mapbox",
    p_message: message,
    p_context: {},
  });
}

function liveFallbackOn(): boolean {
  return mapboxFallbackSwitchOn(Deno.env.get(ROUTING_MAPBOX_FALLBACK_ENV));
}

/** One gate per request. Cache, call cap, and monthly cap. Failures use the fallback matrix. */
export function createMatrixGate(client: MatrixClient) {
  const memory = new Map<string, TravelMatrix>();
  const calls = { count: 0 };
  const consecutiveFailures = { count: 0 };
  const circuitOpen = { value: false };
  let monthlyAlerted = false;
  const resilience = defaultMapboxResilience(liveFallbackOn());

  async function matrixForResult(
    points: { id: string; lat: number; lng: number }[],
    token: string | null,
  ): Promise<{ matrix: TravelMatrix; cached: boolean }> {
    if (!token || points.length < 2 || points.length > 25) {
      return { matrix: fallbackMatrix(points), cached: false };
    }
    const key = matrixCacheKey(points);
    const remembered = memory.get(key);
    if (remembered) {
      return { matrix: { ...remembered, ids: points.map((point) => point.id) }, cached: true };
    }

    const cached = await client
      .from("routing_matrix_cache")
      .select("duration_sec,distance_m,expires_at")
      .eq("cache_key", key)
      .maybeSingle();
    if (!cached.error && cached.data && typeof cached.data.expires_at === "string" && cached.data.expires_at > new Date().toISOString()) {
      const matrix = asMatrix(cached.data, points);
      if (matrix) {
        memory.set(key, matrix);
        return { matrix, cached: true };
      }
    }

    if (calls.count >= MAPBOX_MATRIX_CALLS_PER_REQUEST) {
      return { matrix: fallbackMatrix(points), cached: false };
    }

    if (resilience.enabled && circuitOpen.value) {
      return { matrix: fallbackMatrix(points), cached: false };
    }

    const elements = matrixElements(points.length);
    const claimed = await client.rpc("claim_routing_matrix_elements", {
      p_month: pacificMonth(new Date()),
      p_elements: elements,
      p_cap: MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP,
    });
    // If the cap cannot be read, do not call Mapbox.
    if (claimed.error || claimed.data !== true) {
      if (!claimed.error && !monthlyAlerted) {
        monthlyAlerted = true;
        await alert(client, "Mapbox Matrix monthly cap reached; routing used the fallback matrix");
      }
      return { matrix: fallbackMatrix(points), cached: false };
    }

    const matrix = await matrixOrFallback(points, token, fallbackMatrix, fetch, {
      cache: memory,
      calls,
      maxCalls: MAPBOX_MATRIX_CALLS_PER_REQUEST,
      usedElements: 0,
      monthlyElementCap: Number.MAX_SAFE_INTEGER,
      resilience,
      consecutiveFailures,
      circuitOpen,
      circuitTripAfter: MAPBOX_CIRCUIT_TRIP_AFTER,
      onMapboxFailure: async () => {
        await alert(client, "Mapbox Matrix failed; routing used the fallback matrix");
      },
    });
    if (matrix.source === "mapbox") {
      memory.set(key, matrix);
      const expires = new Date(Date.now() + MAPBOX_MATRIX_CACHE_HOURS * 3600 * 1000).toISOString();
      await client.from("routing_matrix_cache").upsert({
        cache_key: key,
        ids: matrix.ids,
        duration_sec: matrix.durationSec,
        distance_m: matrix.distanceM,
        expires_at: expires,
      });
    }
    return { matrix, cached: false };
  }

  return {
    matrixForResult,
    async matrixFor(
      points: { id: string; lat: number; lng: number }[],
      token: string | null,
    ): Promise<TravelMatrix> {
      return (await matrixForResult(points, token)).matrix;
    },
  };
}
