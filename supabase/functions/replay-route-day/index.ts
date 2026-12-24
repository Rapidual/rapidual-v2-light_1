import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { replayDay, replayOcPilot, ROUTING_API_VERSION, type RoutingStop, type Vehicle } from "../../../packages/routing/src/index.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const allowed = await authorizeAdmin(
    req.headers.get("Authorization"),
    async (authorization) => {
      const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await caller.auth.getUser();
      return user ? { id: user.id } : null;
    },
    async (userId) => {
      const { data } = await adminClient.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return data?.is_admin === true;
    },
  );
  if (!allowed) return json({ error: "admin only" }, 401);

  const body = await req.json() as {
    fixture?: string;
    service_date?: string;
    stops?: RoutingStop[];
    vehicle?: Vehicle;
  };
  if (!body.fixture || body.fixture === "oc-pilot-day") {
    if (!body.stops) return json({ contract: ROUTING_API_VERSION, ...replayOcPilot() });
  }
  if (!body.service_date || !body.stops) return json({ error: "service_date and stops required" }, 400);
  return json({ contract: ROUTING_API_VERSION, ...replayDay({ serviceDate: body.service_date, stops: body.stops, vehicle: body.vehicle }) });
});
