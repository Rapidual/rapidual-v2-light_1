import { supabasePublicConfig } from "@/lib/company";

/** True only when the server says so. No server, no answer, or an older one is "not yet". */
export async function measuringMiles(ask: typeof fetch = fetch): Promise<boolean> {
  const config = supabasePublicConfig();
  if (!config) return false;
  try {
    const res = await ask(`${config.url}/rest/v1/rpc/measuring_miles`, { method: "POST", headers: { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}`, "Content-Type": "application/json" }, body: "{}" });
    return res.ok && (await res.json()) === true;
  } catch {
    return false;
  }
}
