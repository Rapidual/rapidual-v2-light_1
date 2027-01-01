import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { loadHostedEtaObservations, persistHostedEtaModel } from "../_shared/etaHosted.ts";
import {
  etaErrorReport,
  fixtureEtaObservations,
  learnerReady,
  learnEtaModel,
  MIN_ETA_SAMPLES,
  ROUTING_API_VERSION,
  type EtaObservation,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "learn-eta-corrections");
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

  const body = await req.json() as { use_fixture?: boolean; persist?: boolean };
  const observations: EtaObservation[] = await loadHostedEtaObservations(adminClient);

  let gap: string | null = null;
  let used = observations;
  if (observations.length === 0) {
    gap = "No hosted completed stop has arrived_at, completed_at, a ZIP, and a planned ETA. Arrival is not stored on historical stops.";
    if (body.use_fixture === true) {
      used = fixtureEtaObservations();
      gap = "Fixture observations, not hosted completed stops. " + gap;
    }
  }

  const ready = body.use_fixture === true || learnerReady(observations.length, MIN_ETA_SAMPLES);
  const model = ready ? learnEtaModel(used) : { source: "default" as const, sampleCount: observations.length, cells: [] };
  const report = etaErrorReport(used, ready ? gap : (gap ?? `Need ${MIN_ETA_SAMPLES} hosted samples before the learner leaves the default clock. Have ${observations.length}.`));

  let persisted = false;
  if (ready && body.persist !== false && used.length > 0 && body.use_fixture !== true) {
    persisted = await persistHostedEtaModel(adminClient, used);
  }

  return json({
    contract: ROUTING_API_VERSION,
    model,
    report,
    hosted_samples: observations.length,
    min_samples: MIN_ETA_SAMPLES,
    learner_ready: ready && body.use_fixture !== true,
    persisted,
    customer_metrics: "coming_soon",
  });
});
