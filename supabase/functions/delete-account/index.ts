import { handleDeleteAccount } from "../../../packages/utils/src/edge/handlers.ts";
import { userClient, adminClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// Full account deletion (App Store requirement). Verifies the caller's JWT,
// then removes the auth user — every owned row cascades via FK constraints.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const { confirm } = await req.json();
    const { data: { user } } = await userClient(req).auth.getUser();
    const result = await handleDeleteAccount({ confirm }, user ? { id: user.id } : null, {
      deleteUser: async (id) => {
        const { error } = await adminClient.auth.admin.deleteUser(id);
        return error?.message ?? null;
      },
    });
    return json(result.body, result.status);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
