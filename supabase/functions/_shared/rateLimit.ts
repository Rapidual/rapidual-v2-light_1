import { createClient } from "npm:@supabase/supabase-js@2";
import { json } from "./cors.ts";

// quote-laundry must keep loading when no Stripe key is set, so this counter
// does not import clients.ts. The service role is what take_edge_rate_limit allows.
function admin() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

// One counter for every public Edge Function. The database switch
// app_settings.edge_rate_limit can turn it off. It starts on.
// Limits are high enough for a normal phone and for the end-to-end run.
const LIMITS: Record<string, { limit: number; windowSeconds: number }> = {
  "delete-account": { limit: 20, windowSeconds: 600 },
  "stripe-webhook": { limit: 600, windowSeconds: 60 },
  "checkr-webhook": { limit: 300, windowSeconds: 60 },
};

async function callerKey(req: Request): Promise<string> {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const auth = req.headers.get("authorization") ?? "";
  const material = auth || forwarded || "local";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/** Returns a 429 response when this caller is over the limit. Null means continue. */
export async function rateLimit(req: Request, name: string): Promise<Response | null> {
  if (req.method === "OPTIONS" || req.method === "GET") return null;
  const spec = LIMITS[name] ?? { limit: 600, windowSeconds: 60 };
  try {
    const bucket = `${name}:${await callerKey(req)}`.slice(0, 200);
    const { data, error } = await admin().rpc("take_edge_rate_limit", {
      p_bucket: bucket,
      p_limit: spec.limit,
      p_window_seconds: spec.windowSeconds,
    });
    if (error) {
      console.warn(`rate limit unavailable for ${name}`);
      return null;
    }
    if (data === false) return json({ ok: false, error: "Too many requests", message: "Too many requests" }, 429);
  } catch {
    console.warn(`rate limit unavailable for ${name}`);
  }
  return null;
}
