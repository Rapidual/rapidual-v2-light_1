// Loaded with `deno run --preload` before the webhook function. Sends every
// api.stripe.com call to the local fake in w45-e2e.mjs, so no test reaches Stripe.
const FAKE = Deno.env.get("FAKE_STRIPE_URL");
if (!FAKE) throw new Error("FAKE_STRIPE_URL is not set");
const realFetch = globalThis.fetch;
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("https://api.stripe.com")) return realFetch(input, init);
  const target = FAKE + url.slice("https://api.stripe.com".length);
  return realFetch(input instanceof Request ? new Request(target, input) : target, init);
};
