import { corsHeaders, json } from "../_shared/cors.ts";

// Retired. Laundry is not charged when the customer schedules a pickup.
// Scheduling saves a card via stripe-setup-laundry. WashHQ records the real
// bag count with stripe-record-bag-count, which prices the ladder server-side.
// This endpoint no longer creates a PaymentIntent from a client bag count.
Deno.serve((req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return json({
    ok: false,
    code: "charge_after_count",
    message: "Laundry is charged after WashHQ counts the bags. Save a card with stripe-setup-laundry.",
  }, 410);
});
