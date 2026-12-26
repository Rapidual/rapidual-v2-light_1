import {
  customerMetricsForHubs,
  hubForStops,
  hubPoint,
  resolveHubCatalog,
  throughputSettingsFrom,
  type HubCatalog,
  type ThroughputSettings,
  type WashHub,
} from "../../../packages/routing/src/index.ts";

/** Runtime shape only. A structural Supabase client type makes deno check recurse. */
interface HostedClient {
  // deno-lint-ignore no-explicit-any
  from: (table: string) => any;
}

export interface HostedHubs {
  catalog: HubCatalog;
  multiHubEnabled: boolean;
  throughput: ThroughputSettings;
  primary: WashHub;
  depotPoint: { lat: number; lng: number };
  placeholder: boolean;
  customerMetrics: "coming_soon" | "ready";
}

export async function loadHostedHubs(client: HostedClient): Promise<HostedHubs> {
  const [depotsRes, multiRes, throughputRes] = await Promise.all([
    client.from("depots").select("id,name,lat,lng,address_line,is_placeholder"),
    client.from("app_settings").select("value").eq("key", "routing_multi_hub").maybeSingle(),
    client.from("app_settings").select("value").eq("key", "routing_washhq_throughput").maybeSingle(),
  ]);
  const catalog = resolveHubCatalog(depotsRes.error ? [] : depotsRes.data, multiRes.error ? null : multiRes.data?.value ?? null);
  const throughput = throughputSettingsFrom(throughputRes.error ? null : throughputRes.data?.value ?? null);
  return {
    catalog,
    multiHubEnabled: catalog.enabled,
    throughput,
    primary: catalog.primary,
    depotPoint: hubPoint(catalog.primary),
    placeholder: catalog.primary.placeholder,
    customerMetrics: customerMetricsForHubs(catalog.enabled ? catalog.hubs : [catalog.primary]),
  };
}

export function hostedHubForStops(hosted: HostedHubs, stops: { lat: number; lng: number }[]): WashHub {
  return hubForStops(hosted.catalog, stops);
}
