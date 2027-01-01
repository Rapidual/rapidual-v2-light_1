import { handleShopifyWebhook } from "../../../packages/retailer-sync/src/handlers.ts";
import { retailerSyncStore } from "../retailer-catalog-sync/db.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// Shopify signs the raw body with HMAC-SHA256. There is no Supabase user JWT.
// Hosted deploy needs verify_jwt = false. The function checks the signature itself.
// While retailer_catalog_sync is off, a verified or unverified call is ignored with 200
// only after the flag check; a bad signature is 401 once the flag is on.

serve("retailer-webhook-shopify", async (req) => {
  const limited = await rateLimit(req, "retailer-webhook-shopify");
  if (limited) return limited;
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const rawBody = await req.text();
  const store = await retailerSyncStore();
  const result = await handleShopifyWebhook(store, {
    rawBody,
    hmacHeader: req.headers.get("x-shopify-hmac-sha256"),
    topic: req.headers.get("x-shopify-topic"),
    shopDomain: req.headers.get("x-shopify-shop-domain"),
  });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "Content-Type": "application/json" },
  });
});
