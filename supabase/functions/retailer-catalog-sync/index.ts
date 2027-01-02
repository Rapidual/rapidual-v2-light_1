import { corsHeaders, json } from "../_shared/cors.ts";
import { runCatalogSync, runCsvAction } from "../../../packages/retailer-sync/src/handlers.ts";
import { callerMaySync, retailerSyncStore } from "./db.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// On-demand and scheduled catalog sync, plus CSV dry-run and commit.
// Gated by app_settings.retailer_catalog_sync. Off by default.
//
// Callers: a signed-in store runner, an admin, the service role, or
// x-retailer-sync-secret for the scheduled job.
//
// Deploy with verify_jwt = false when the scheduled job uses the shared secret.
// The function still checks the caller itself.

serve("retailer-catalog-sync", async (req) => {
  const limited = await rateLimit(req, "retailer-catalog-sync");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, message: "Bad request" }, 400);

  const store = await retailerSyncStore();
  if (!(await store.flagEnabled())) return json({ ok: false, code: "off", message: "Catalog sync isn't open yet." }, 409);

  const action = String(body.action ?? "sync");

  if (action === "scheduled") {
    const secret = Deno.env.get("RETAILER_SYNC_SECRET");
    const header = req.headers.get("x-retailer-sync-secret");
    const service = (req.headers.get("Authorization") ?? "") === `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`;
    if (!service && !(secret && header === secret)) return json({ ok: false, message: "Forbidden" }, 403);
    const connections = (await store.listConnections()).filter((row) => row.status === "active" && row.provider !== "csv");
    const results = [];
    for (const connection of connections) {
      results.push({ connectionId: connection.id, ...(await runCatalogSync(store, { connectionId: connection.id, trigger: "scheduled" })).body });
    }
    return json({ ok: true, results });
  }

  const connectionId = typeof body.connectionId === "string" ? body.connectionId : "";
  if (!UUID.test(connectionId)) return json({ ok: false, message: "connectionId is required" }, 400);
  const connection = await store.getConnection(connectionId);
  if (!connection) return json({ ok: false, message: "That connection is gone." }, 404);
  if (!(await callerMaySync(req, connection.storeId))) return json({ ok: false, message: "Forbidden" }, 403);

  if (action === "csv_preview" || action === "csv_commit") {
    const csv = typeof body.csv === "string" ? body.csv : "";
    if (!csv) return json({ ok: false, message: "Send the CSV text." }, 400);
    const result = await runCsvAction(store, { connectionId, csv, commit: action === "csv_commit" });
    return json(result.body, result.status);
  }

  if (action !== "sync") return json({ ok: false, message: "Unknown action" }, 400);
  const result = await runCatalogSync(store, { connectionId, trigger: "manual", dryRun: body.dryRun === true });
  return json(result.body, result.status);
});
