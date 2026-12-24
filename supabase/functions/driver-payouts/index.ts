import { adminClient, stripe, stripeConfigured, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { liveKey, lookUpAccount, payoutAccount, saveAccount } from "../_shared/payouts.ts";

// A driver sets up where they're paid, on Stripe's own pages. Rapidual never sees a
// bank account, a card, or a Social Security number.
//   { action: "open" }     a link: setup until Stripe has what it needs, then their Stripe page
//   { action: "refresh" }  asks Stripe how the account is doing

/** Stripe's setup page sends them here at the end. It's plain text, because that's all it needs to be. */
const donePage = () => new Response("All set. Close this page to go back to Rapidual.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method === "GET") return donePage();
  try {
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in again" }, 401);
    const { data: profile } = await adminClient.from("profiles").select("is_driver").eq("id", user.id).maybeSingle();
    if (profile?.is_driver !== true) return json({ ok: false, message: "Only drivers can set up pay" }, 403);

    const found = await payoutAccount(user.id);
    if (found.mode === "off") return json({ ok: false, code: "off", message: "Payouts aren't open yet" }, 409);
    // A test switch with a live key, or the other way around, would mix real and pretend money.
    if (!stripeConfigured() || (found.mode === "live") !== liveKey()) return json({ ok: false, code: "not_configured", message: "Payouts aren't set up yet" }, 503);

    const body = await req.json().catch(() => null) as { action?: unknown } | null;
    if (body?.action === "refresh") {
      if (!found.account) return json({ ok: true, ready: false });
      const state = await lookUpAccount(found.account);
      await saveAccount(user.id, found.account, state);
      return json({ ok: true, ready: state.ready });
    }
    if (body?.action !== "open") return json({ ok: false, message: "Unknown action" }, 400);

    let account = found.account;
    if (!account) {
      const made = await stripe.accounts.create({
        type: "express",
        country: "US",
        email: user.email,
        business_type: "individual",
        capabilities: { transfers: { requested: true } },
        metadata: { rapidual_driver: user.id },
      }, { idempotencyKey: `driver-account:${user.id}` });
      account = await saveAccount(user.id, made.id, { ready: false, needsInfo: true });
    }
    const state = await lookUpAccount(account);
    await saveAccount(user.id, account, state);
    if (!state.needsInfo) {
      const page = await stripe.accounts.createLoginLink(account);
      return json({ ok: true, url: page.url });
    }
    const here = `${Deno.env.get("SUPABASE_URL")}/functions/v1/driver-payouts`;
    const link = await stripe.accountLinks.create({ account, type: "account_onboarding", refresh_url: here, return_url: here });
    return json({ ok: true, url: link.url });
  } catch (error) {
    console.error("driver-payouts", error instanceof Error ? error.message : error);
    return json({ ok: false, message: "Stripe didn't open. Try again in a minute." }, 502);
  }
});
