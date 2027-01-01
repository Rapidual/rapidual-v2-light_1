# Founder Ops Command Center

Private operations console for Rapidual in Orange County. It is separate from the public site and from the customer, driver, and WashHQ modes in the consumer app.

The console reads live orders, driver shifts, WashHQ bag custody, problem reports, 48-hour rewash or refund requests, damage claims capped at $100 per order, `app_settings` flags, and system health. It never invents sample orders or metrics. An empty board means there is nothing live.

## What you need

- An admin account (`profiles.is_admin = true`) or a founder claim on the signed-in user (`app_metadata.role = founder` or `app_metadata.founder = true`).
- The hosted Supabase project URL and the public anon key.
- The `founder-ops-console` Edge Function deployed on that project.

The service role key stays on the server. It never goes in `apps/ops`, chat, or a commit.

## Sign in

1. Open the private ops URL on a MacBook or phone.
2. Sign in with the admin email and password.
3. The app calls `founder-ops-console` with that session. A missing or invalid session is rejected. A signed-in customer is rejected.

If the account is not an admin, set `is_admin` with the service role or the SQL editor. Role flags are not self-serve.

## Deploy the Edge Function

From a commit that already has the hosted schema:

```bash
supabase functions deploy founder-ops-console
```

The function checks the JWT itself, then checks admin or founder. It fails closed.

## Deploy `apps/ops` privately

Build the static app:

```bash
pnpm install
cp apps/ops/.env.example apps/ops/.env
# fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
pnpm --filter @rapidual/ops build
```

Host `apps/ops/dist` behind one of these, and keep the URL off the public site:

- **Cloudflare Access.** Put the hostname behind an Access policy that only allows the founder identity. This is the preferred lock.
- **Vercel password protection** or Vercel Authentication on a private project. Do not attach the public marketing domain.
- **Supabase admin auth alone** is not enough if the URL is public. Pair it with Access or password protection so a stranger never sees the sign-in form.

Add the private origin to Supabase Auth redirect URLs if the project requires it.

## Daily checklist

Work this list once in the morning and again before the last return window.

1. **Live orders.** Open Live orders. Confirm active laundry, shop, retail, and on-demand rows match what dispatch is running. SLA breach rows come first.
2. **On-demand window.** The board shows whether Pick up now is inside 8 AM–8 PM Pacific, in the 21 pilot ZIPs. It is closed on Christmas Day and New Year's Day.
3. **Drivers.** Check who is online and whose GPS is stale.
4. **WashHQ.** Look at bags at WashHQ, washing, and ready. Bags sitting more than 18 hours need a person.
5. **Triage.** Open each customer report. For a rewash or refund, confirm the 48-hour window. For damage, keep the payout at or under $100 for that order. Use the checklist, then finish the money or rewash in the existing admin tools.
6. **Flags.** Read every switch before changing one. High-impact switches, including on-demand, driver offers, marketplace, shop, payment guards, payouts, and dispatch switches, ask you to type a confirmation phrase. Stripe live mode is read-only here.
7. **Health.** Confirm the migration version, Edge Function reachability, and Stripe webhook counts. Failed or mismatch events need a person. Secret values never appear on this screen.

## Flag changes

The control plane reads `app_settings` and writes only allowlisted keys. Each write is logged by the Edge Function with the actor, key, previous value, and next value. If a confirmation phrase is missing or wrong, nothing changes.

## Local run

```bash
pnpm --filter @rapidual/ops dev
```

The Vite app listens on port 5174. Without a live function deploy, sign-in can succeed and the board will say the console could not load. That is expected until `founder-ops-console` is on the project.
