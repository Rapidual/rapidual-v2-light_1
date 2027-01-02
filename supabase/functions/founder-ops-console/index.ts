import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { handleFounderOps, type OpsStore } from "./handler.ts";
import type { AuthProfile, AuthUser } from "../../../packages/ops-console/src/auth.ts";
import type {
  RawAppSetting,
  RawBag,
  RawClaim,
  RawDriverLocation,
  RawDriverShift,
  RawJob,
  RawOpsAlert,
  RawOrder,
  RawProfile,
  RawRetailOrder,
  RawShopOrder,
  RawStripeEvent,
  SnapshotInput,
} from "../../../packages/ops-console/src/types.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const REACHABILITY = [
  "founder-ops-console",
  "stripe-webhook",
  "scan-ops-alerts",
  "email-problem-report",
  "request-pickup",
];

function stripePrefix(): SnapshotInput["stripeSecretPrefix"] {
  const key = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  if (key.startsWith("sk_live")) return "sk_live";
  if (key.startsWith("sk_test")) return "sk_test";
  return "unset";
}

async function pingFunctions(): Promise<SnapshotInput["functionReachability"]> {
  const base = `${SUPABASE_URL}/functions/v1`;
  return Promise.all(REACHABILITY.map(async (name) => {
    try {
      const res = await fetch(`${base}/${name}`, { method: "OPTIONS" });
      return { name, ok: res.ok || res.status === 204 || res.status === 200, detail: `HTTP ${res.status}` };
    } catch {
      return { name, ok: false, detail: "unreachable" };
    }
  }));
}

async function readMigrationVersion(): Promise<string | null> {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/schema_migrations?select=version&order=version.desc&limit=1`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Accept-Profile": "supabase_migrations",
      },
    });
    if (!res.ok) return null;
    const rows = await res.json() as Array<{ version?: unknown }>;
    const version = rows[0]?.version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

function createStore(): OpsStore {
  const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  return {
    lookupUser: async (authorization) => {
      const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await caller.auth.getUser();
      if (!user) return null;
      return { id: user.id, appMetadata: (user.app_metadata ?? null) as AuthUser["appMetadata"] };
    },
    loadProfile: async (userId) => {
      const { data } = await admin.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return (data ?? null) as AuthProfile | null;
    },
    loadSettings: async () => {
      const { data, error } = await admin.from("app_settings").select("key,value,updated_at");
      if (error) throw new Error("settings");
      return (data ?? []) as RawAppSetting[];
    },
    saveSetting: async (key, value) => {
      const { error } = await admin.from("app_settings").update({ value, updated_at: new Date().toISOString() }).eq("key", key);
      if (error) throw new Error("settings write");
    },
    audit: (line) => {
      console.info(JSON.stringify(line));
    },
    loadSnapshot: async (now) => {
      const [
        orders,
        jobs,
        retail,
        shop,
        bags,
        shifts,
        locations,
        claims,
        alerts,
        settings,
        events,
        returns,
        migrationVersion,
        functionReachability,
      ] = await Promise.all([
        admin.from("orders").select("id,stage,zip,bag_count,scheduled_for,payment_status,created_at,user_id,driver,rewash_of").neq("stage", "delivered").limit(200),
        admin.from("jobs").select("id,mode,state,zip,bags,order_id,driver_id,search_started_at,created_at,user_id").eq("mode", "on_demand").limit(200),
        admin.from("retail_orders").select("id,status,payment_status,created_at,user_id").limit(200),
        admin.from("shop_orders").select("id,state,zip,payment_status,created_at,user_id").limit(200),
        admin.from("bags").select("id,order_id,custody,custody_at").neq("custody", "delivered").limit(400),
        admin.from("driver_shifts").select("driver_id,started_at,ended_at").is("ended_at", null).limit(100),
        admin.from("driver_locations").select("driver_id,seen_at").limit(100),
        admin.from("claims").select("id,order_id,retail_order_id,user_id,issue,details,status,wants,asked_cents,decided_cents,created_at,resolved_at").neq("status", "resolved").limit(200),
        admin.from("ops_alerts").select("id,kind,issue,details,status,order_id,created_at,customer_name").eq("status", "open").limit(200),
        admin.from("app_settings").select("key,value,updated_at"),
        admin.from("stripe_events").select("id,event_type,status,created_at,updated_at").order("created_at", { ascending: false }).limit(100),
        admin.from("stops").select("order_id,completed_at").eq("kind", "laundry_return").eq("status", "completed").limit(400),
        readMigrationVersion(),
        pingFunctions(),
      ]);

      const orderRows = (orders.data ?? []) as RawOrder[];
      const jobRows = (jobs.data ?? []) as RawJob[];
      const retailRows = (retail.data ?? []) as RawRetailOrder[];
      const shopRows = (shop.data ?? []) as RawShopOrder[];
      const claimRows = (claims.data ?? []) as RawClaim[];
      const shiftRows = (shifts.data ?? []) as RawDriverShift[];
      const userIds = [...new Set([
        ...orderRows.map((row) => row.user_id),
        ...jobRows.map((row) => row.user_id),
        ...retailRows.map((row) => row.user_id),
        ...shopRows.map((row) => row.user_id),
        ...claimRows.map((row) => row.user_id),
        ...shiftRows.map((row) => row.driver_id),
        ...jobRows.map((row) => row.driver_id),
      ].filter((id): id is string => typeof id === "string" && id.length > 0))];

      let profiles: RawProfile[] = [];
      if (userIds.length > 0) {
        const { data } = await admin.from("profiles").select("id,full_name,is_admin,is_driver").in("id", userIds);
        profiles = (data ?? []) as RawProfile[];
      }

      const deliveredAtByOrder: Record<string, string> = {};
      for (const row of (returns.data ?? []) as Array<{ order_id?: string | null; completed_at?: string | null }>) {
        if (row.order_id && row.completed_at) {
          const prev = deliveredAtByOrder[row.order_id];
          if (!prev || row.completed_at > prev) deliveredAtByOrder[row.order_id] = row.completed_at;
        }
      }

      return {
        now,
        orders: orderRows,
        jobs: jobRows,
        retailOrders: retailRows,
        shopOrders: shopRows,
        bags: (bags.data ?? []) as RawBag[],
        shifts: shiftRows,
        locations: (locations.data ?? []) as RawDriverLocation[],
        profiles,
        claims: claimRows,
        alerts: (alerts.data ?? []) as RawOpsAlert[],
        settings: (settings.data ?? []) as RawAppSetting[],
        stripeEvents: (events.data ?? []) as RawStripeEvent[],
        migrationVersion,
        stripeSecretPrefix: stripePrefix(),
        functionReachability,
        deliveredAtByOrder,
      };
    },
  };
}

serve("founder-ops-console", async (req) => {
  const limited = await rateLimit(req, "founder-ops-console");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const result = await handleFounderOps({
      method: req.method,
      authorization: req.headers.get("Authorization"),
      body,
    }, createStore());
    return json(result.body, result.status);
  } catch (error) {
    caught(req, error);
    console.error("founder-ops-console", error instanceof Error ? error.message : "error");
    return json({ error: "The ops console could not load. Try again." }, 500);
  }
});
