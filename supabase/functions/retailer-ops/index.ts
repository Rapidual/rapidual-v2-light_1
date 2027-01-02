import { createClient } from "npm:@supabase/supabase-js@2";
import { handleRetailerOps } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

serve("retailer-ops", async (req) => {
  const limited = await rateLimit(req, "retailer-ops");
  if (limited) return limited;
  const authorization = req.headers.get("Authorization") ?? "";
  const client = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  return handleRetailerOps(req, {
    caller: async () => {
      if (!authorization) return null;
      const { data, error } = await client.auth.getUser();
      return error || !data.user ? null : { id: data.user.id };
    },
    rpc: async (name, args) => {
      const { data, error } = await client.rpc(name, args);
      return { data, error: error ? { message: error.message, code: error.code, hint: error.hint } : null };
    },
  });
});
