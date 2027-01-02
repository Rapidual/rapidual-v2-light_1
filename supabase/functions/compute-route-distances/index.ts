import { createClient } from "npm:@supabase/supabase-js@2";
import { authorize } from "./auth.ts";
import { createDistanceStore } from "./db.ts";
import { handleRequest } from "./http.ts";
import { requestDirections } from "./mapbox.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

// Its own clients: the shared module also builds a Stripe client, which this job does not need.
const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

serve("compute-route-distances", async (req) => {
  const limited = await rateLimit(req, "compute-route-distances");
  if (limited) return limited;
  return handleRequest(req, {
  authorize: (request, body) => authorize({
    authorization: request.headers.get("Authorization"),
    signature: request.headers.get("x-route-signature"),
    body,
  }, {
    secret: blankToNull(Deno.env.get("ROUTE_DISTANCES_SECRET")),
    now: new Date(),
    lookupUser: async (authorization) => {
      const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await caller.auth.getUser();
      return user ? { id: user.id } : null;
    },
    isAdmin: async (userId) => {
      const { data } = await adminClient.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return data?.is_admin === true;
    },
  }),
  store: createDistanceStore(adminClient),
  depotId: Deno.env.get("DEPOT_ID") || "washhq",
  mapboxToken: blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")),
  now: () => new Date(),
  directions: (coords, token) => requestDirections(coords, token),
});
});
