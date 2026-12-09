# Edge Functions

| Function | Called by | Purpose |
|---|---|---|
| `stripe-setup-laundry` | consumer schedule flow | SetupIntent (`usage: off_session`) so the pickup can be charged later. Returns a PaymentSheet setup secret. `action: "confirm"` stores the payment method on the order after Stripe says the setup succeeded. |
| `stripe-record-bag-count` | WashHQ desk in the driver app | Records the real bag count and creates an off-session PaymentIntent for the server ladder. Does **not** mark the order paid. |
| `stripe-charge-cart` | consumer cart | Creates the retail order and a PaymentIntent from `retail_products`. Client prices are ignored. |
| `stripe-charge-tip` | consumer rating | PaymentIntent for a tip. Webhook writes `tip_cents` only if it matches the stored amount and customer. |
| `stripe-payment-methods` | consumer wallet | List, save, detach, or default a card. |
| `stripe-webhook` | Stripe | Signature-verified. Marks laundry/cart paid, or records a tip, only when the PaymentIntent matches the row. Also saves a laundry card on `setup_intent.succeeded`. |
| `send-push` | ops / DB webhook | Push + inbox. Requires `x-push-secret`. |
| `delete-account` | consumer profile | Deletes the auth user. |
| `stripe-charge-bag` | nothing | Retired. Returns 410. Do not charge from a client bag count. |

`stripe-subscribe` and `stripe-portal` are not part of this app.

## Why a SetupIntent, not a 7-day authorization

The bag count happens at WashHQ after the route runs, and a pickup can be scheduled more than a week out. A manual-capture PaymentIntent expires in about 7 days and would hold an estimate that may be wrong. A SetupIntent saves the card with `usage: off_session` and does not expire. The tradeoff: funds are not held, so the later charge can be declined. `stripe-record-bag-count` leaves `payment_status = failed` in that case and can be retried after the customer updates the card.

## Required secrets

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_...
supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...
supabase secrets set WASHHQ_FN_SECRET=...   # or set profiles.is_washhq for staff accounts
# SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected automatically.
```

There are no Stripe Price IDs to create. Laundry amounts are computed in code. Marketplace amounts come from `retail_products`.

## Deploy

```bash
supabase functions deploy stripe-setup-laundry stripe-record-bag-count stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook send-push delete-account
```

`config.toml` sets `verify_jwt = false` for `stripe-webhook`, `send-push`, and `stripe-record-bag-count`. Those functions authenticate themselves (Stripe signature, `x-push-secret`, `x-washhq-secret` or an `is_washhq` user).

## WashHQ bag count

```bash
curl -X POST "$SUPABASE_URL/functions/v1/stripe-record-bag-count" \
  -H "Content-Type: application/json" \
  -H "x-washhq-secret: $WASHHQ_FN_SECRET" \
  -d '{"orderId":"<orders.id>","bagCount":3}'
```

A signed-in user with `profiles.is_washhq = true` can call it with their JWT instead of the secret. The WashHQ desk in `apps/driver` does that after the bags are scanned in. With no Stripe key the screen keeps the count locally and says the card was not charged.

The client `src/lib/payments.ts` falls back to a simulated success when Stripe is not configured (`code: "not_configured"`) or the function is not deployed, so the app still schedules without keys.
