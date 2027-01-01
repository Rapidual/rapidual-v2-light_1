import { handleSquareWebhook } from "../../../packages/retailer-sync/src/handlers.ts";
import { retailerSyncStore } from "../retailer-catalog-sync/db.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// Square signs notification URL + raw body. There is no Supabase user JWT.
// Hosted deploy needs verify_jwt = false. The function checks the signature itself.
// SQUARE_WEBHOOK_URL must be the exact URL registered with Square.

serve("retailer-webhook-square", async (req) => {
  const limited = await rateLimit(req, "retailer-webhook-square");
  if (limited) return limited;
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const rawBody = await req.text();
  const store = await retailerSyncStore();
  const notificationUrl = Deno.env.get("SQUARE_WEBHOOK_URL") ?? new URL(req.url).origin + new URL(req.url).pathname;
  const result = await handleSquareWebhook(store, {
    rawBody,
    signatureHeader: req.headers.get("x-square-hmacsha256-signature"),
    notificationUrl,
  });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "Content-Type": "application/json" },
  });
});
