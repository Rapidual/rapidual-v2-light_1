import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  rankInsertion,
  ROUTING_API_VERSION,
  type InsertionCandidate,
  type LiveRoute,
} from "../../../packages/routing/src/index.ts";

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

  const { data: enabled, error } = await adminClient.rpc("routing_insertion_enabled");
  const body = await req.json() as { candidate?: InsertionCandidate; routes?: LiveRoute[] };
  const result = rankInsertion({
    enabled: error ? false : enabled === true,
    candidate: body.candidate ?? { kind: "laundry_on_demand", stops: [] },
    routes: body.routes ?? [],
  });
  return json({
    contract: ROUTING_API_VERSION,
    ...result,
    offers_created: false,
  });
});
