import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  mapboxFallbackSwitchOn,
  ROUTING_MAPBOX_FALLBACK_ENV,
  runRoutingPreflight,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "routing-preflight");
  if (limited) return limited;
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

  const body = await req.json().catch(() => ({})) as { live?: boolean };
  const report = await runRoutingPreflight({
    enabled: mapboxFallbackSwitchOn(Deno.env.get(ROUTING_MAPBOX_FALLBACK_ENV)),
    token: blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")),
    live: body.live === true,
  });
  return json(report);
});
