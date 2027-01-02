import { createClient } from "npm:@supabase/supabase-js@2";
import { handleRequest } from "./handler.ts";
import { calendarQuarter, type RateSchedule } from "../../../packages/driver-compliance/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

serve("driver-prop22-calc", async (req) => {
  const limited = await rateLimit(req, "driver-prop22-calc");
  if (limited) return limited;
  return handleRequest(req, {
  enabled: async () => {
    const { data } = await admin.rpc("driver_compliance_prop22");
    return data === true;
  },
  caller: async () => {
    const mine = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: { user } } = await mine.auth.getUser();
    if (!user) return null;
    const { data } = await admin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    return { id: user.id, isAdmin: data?.is_admin === true };
  },
  rates: async () => {
    const { data, error } = await admin.from("prop22_rate_schedules").select("jurisdiction, effective_from, effective_to, min_wage_cents, mile_cents, wage_numerator, wage_denominator, source");
    if (error) throw new Error("rates failed");
    return (data ?? []).map((row) => ({
      jurisdiction: row.jurisdiction,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      minWageCents: row.min_wage_cents,
      mileCents: row.mile_cents,
      wageNumerator: row.wage_numerator,
      wageDenominator: row.wage_denominator,
      source: row.source,
    } satisfies RateSchedule));
  },
  quarterMinutes: async (driverId, periodStart) => {
    const quarter = calendarQuarter(periodStart);
    const { data, error } = await admin
      .from("driver_prop22_periods")
      .select("engaged_minutes, period_start, period_end")
      .eq("driver_id", driverId)
      .gte("period_end", quarter.start)
      .lte("period_start", quarter.end);
    if (error) throw new Error("periods failed");
    return (data ?? []).reduce((sum, row) => sum + (row.engaged_minutes ?? 0), 0);
  },
  finalize: async (row) => {
    const { error } = await admin.rpc("finalize_driver_prop22_period", {
      p_driver: row.driverId,
      p_period_start: row.periodStart,
      p_engaged_minutes: row.engagedMinutes,
      p_engaged_miles: row.engagedMiles,
      p_base_earnings_cents: row.baseEarningsCents,
      p_tips_cents: row.tipsCents,
      p_floor_cents: row.floorCents,
      p_top_up_cents: row.topUpCents,
    });
    if (error) throw new Error("finalize failed");
  },
  });
});
