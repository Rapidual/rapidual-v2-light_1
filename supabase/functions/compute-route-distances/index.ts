import { adminClient, userClient } from "../_shared/clients.ts";
import { authorize } from "./auth.ts";
import { createDistanceStore } from "./db.ts";
import { handleRequest } from "./http.ts";
import { requestDirections } from "./mapbox.ts";

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

Deno.serve((req) => handleRequest(req, {
  authorize: (request) => authorize(request.headers.get("Authorization"), {
    serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? null,
    lookupUser: async (authorization) => {
      const probe = new Request(request.url, {
        headers: authorization ? { Authorization: authorization } : {},
      });
      const { data: { user } } = await userClient(probe).auth.getUser();
      return user ? { id: user.id } : null;
    },
    isAdmin: async (userId) => {
      const { data } = await adminClient.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return data?.is_admin === true;
    },
  }),
  store: createDistanceStore(),
  depotId: Deno.env.get("DEPOT_ID") || "washhq",
  mapboxToken: blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")),
  now: () => new Date(),
  directions: (coords, token) => requestDirections(coords, token),
}));
