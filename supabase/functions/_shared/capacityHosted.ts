import {
  capacityRouteSettingsFrom,
  type CapacityRouteSettings,
} from "../../../packages/routing/src/index.ts";

/** Runtime shape only. A structural Supabase client type makes deno check recurse. */
interface HostedClient {
  // deno-lint-ignore no-explicit-any
  from: (table: string) => any;
}

export async function loadCapacityRouteSettings(client: HostedClient): Promise<CapacityRouteSettings> {
  const { data, error } = await client.from("app_settings").select("value").eq("key", "routing_capacity").maybeSingle();
  if (error) return capacityRouteSettingsFrom(null);
  return capacityRouteSettingsFrom(data?.value ?? null);
}
