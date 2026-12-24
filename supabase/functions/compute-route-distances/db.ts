import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { DayWrite, DepotRow, DistanceStore, ExistingDistance, RetailerRow, StopInput } from "./types.ts";

const PAGE = 1000;

type StopRecord = {
  id: string;
  assigned_driver_id: string | null;
  service_date: string;
  seq: number;
  kind: string;
  lat: number | null;
  lng: number | null;
  retailer_id: string | null;
  completed_at: string | null;
  updated_at: string;
  coord_source?: string | null;
};

async function eachPage<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw new Error("read_failed");
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/**
 * 0020_stop_coord_source.sql adds stops.coord_source. This check is the
 * information_schema guard from migration 0044. When the column is absent the
 * job still excludes the migration 0005 fallback coordinate.
 */
async function stopsHaveCoordSource(adminClient: SupabaseClient): Promise<boolean> {
  const { data, error } = await adminClient.rpc("stops_have_coord_source");
  if (error) throw new Error("coord_source_check_failed");
  return data === true;
}

export function createDistanceStore(adminClient: SupabaseClient): DistanceStore {
  return {
    async readDepot(id: string): Promise<DepotRow | null> {
      const { data, error } = await adminClient
        .from("depots")
        .select("lat, lng, is_placeholder, updated_at")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("depot_read_failed");
      if (!data) return null;
      return {
        lat: data.lat as number | null,
        lng: data.lng as number | null,
        isPlaceholder: data.is_placeholder === true,
        updatedAt: String(data.updated_at),
      };
    },

    async readRetailers(): Promise<RetailerRow[]> {
      const rows = await eachPage<{ retailer_id: string; lat: number; lng: number }>((from, to) =>
        adminClient.from("retailer_locations").select("retailer_id, lat, lng").order("retailer_id").range(from, to)
      );
      return rows.map((row) => ({ retailerId: row.retailer_id, lat: row.lat, lng: row.lng }));
    },

    async readCompletedStops({ serviceDates, driverId }): Promise<StopInput[]> {
      const withSource = await stopsHaveCoordSource(adminClient);
      const columns: string = withSource
        ? "id, assigned_driver_id, service_date, seq, kind, lat, lng, retailer_id, completed_at, updated_at, coord_source"
        : "id, assigned_driver_id, service_date, seq, kind, lat, lng, retailer_id, completed_at, updated_at";
      const rows = await eachPage<StopRecord>((from, to) => {
        let query = adminClient
          .from("stops")
          .select(columns)
          .eq("status", "completed")
          .not("assigned_driver_id", "is", null)
          .in("service_date", serviceDates)
          .order("id")
          .range(from, to);
        if (driverId) query = query.eq("assigned_driver_id", driverId);
        return query.returns<StopRecord[]>();
      });
      return rows.flatMap((row) => {
        if (!row.assigned_driver_id) return [];
        return [{
          id: row.id,
          driverId: row.assigned_driver_id,
          serviceDate: row.service_date,
          seq: row.seq,
          kind: row.kind,
          lat: row.lat,
          lng: row.lng,
          retailerId: row.retailer_id,
          completedAt: row.completed_at,
          updatedAt: row.updated_at,
          coordSource: withSource && typeof row.coord_source === "string" ? row.coord_source : null,
        }];
      });
    },

    async readExisting({ serviceDates, driverId }): Promise<ExistingDistance[]> {
      const rows = await eachPage<{
        driver_id: string;
        service_date: string;
        computed_at: string;
        status: string;
      }>((from, to) => {
        let query = adminClient
          .from("route_day_distances")
          .select("driver_id, service_date, computed_at, status")
          .in("service_date", serviceDates)
          .order("driver_id")
          .range(from, to);
        if (driverId) query = query.eq("driver_id", driverId);
        return query;
      });
      return rows.map((row) => ({
        driverId: row.driver_id,
        serviceDate: row.service_date,
        computedAt: row.computed_at,
        status: row.status,
      }));
    },

    async writeDay(day: DayWrite): Promise<void> {
      const { error: upsertError } = await adminClient.from("route_day_distances").upsert({
        driver_id: day.driverId,
        service_date: day.serviceDate,
        combined_m: day.combinedM,
        laundry_only_m: day.laundryM,
        retail_only_m: day.retailM,
        stops_with_coords: day.stopsWithCoords,
        stops_total: day.stopsTotal,
        provider: day.provider,
        computed_at: day.computedAt,
        depot_lat: day.depotLat,
        depot_lng: day.depotLng,
        stops_hash: day.stopsHash,
        stops_excluded: day.stopsExcluded,
        status: day.status,
        error: day.error,
      }, { onConflict: "driver_id,service_date" });
      if (upsertError) throw new Error("distance_write_failed");

      const { error: deleteError } = await adminClient
        .from("route_day_legs")
        .delete()
        .eq("driver_id", day.driverId)
        .eq("service_date", day.serviceDate);
      if (deleteError) throw new Error("legs_delete_failed");
      if (day.legs.length === 0) return;

      const { error: insertError } = await adminClient.from("route_day_legs").insert(day.legs.map((leg) => ({
        driver_id: day.driverId,
        service_date: day.serviceDate,
        route_kind: leg.routeKind,
        leg_index: leg.legIndex,
        from_stop_id: leg.fromStopId,
        to_stop_id: leg.toStopId,
        meters: leg.meters,
        seconds: leg.seconds,
        is_empty_leg: leg.isEmptyLeg,
      })));
      if (insertError) {
        // A failed leg write must not leave an ok row that the next run would skip.
        await adminClient.from("route_day_distances").update({
          status: "failed",
          error: "legs_write_failed",
          combined_m: null,
          laundry_only_m: null,
          retail_only_m: null,
        }).eq("driver_id", day.driverId).eq("service_date", day.serviceDate);
        throw new Error("legs_write_failed");
      }
    },
  };
}
