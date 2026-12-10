#!/usr/bin/env bash
# Link Supabase, apply migrations, set Stripe secrets, deploy edge functions.
# Runs against YOUR project — refuses to run if a prerequisite or key is missing.
set -euo pipefail

need() { command -v "$1" >/dev/null 2>&1 || { echo "✗ '$1' not found. Install it first (see DEPLOY.md §0)."; exit 1; }; }
req()  { [ -n "${!1:-}" ] || { echo "✗ env var $1 is required. e.g. $1=... ./scripts/setup-backend.sh"; exit 1; }; }

need supabase
req  SUPABASE_PROJECT_REF
req  STRIPE_SECRET_KEY

echo "→ Linking project $SUPABASE_PROJECT_REF"
supabase link --project-ref "$SUPABASE_PROJECT_REF"

echo "→ Applying migrations (0007–0019 are reserved; 0021 is route distances)"
supabase db push

echo "→ Setting Stripe secret (SUPABASE_* keys are injected automatically)"
supabase secrets set STRIPE_SECRET_KEY="$STRIPE_SECRET_KEY"
if [ -n "${STRIPE_WEBHOOK_SECRET:-}" ]; then
  supabase secrets set STRIPE_WEBHOOK_SECRET="$STRIPE_WEBHOOK_SECRET"
else
  echo "⚠ STRIPE_WEBHOOK_SECRET is not set. stripe-webhook will reject events until you add it (DEPLOY.md §3b)."
fi
if [ -n "${WASHHQ_FN_SECRET:-}" ]; then
  supabase secrets set WASHHQ_FN_SECRET="$WASHHQ_FN_SECRET"
else
  echo "⚠ WASHHQ_FN_SECRET is not set. Record bag counts with a profile where is_washhq = true, or set the secret."
fi

if [ -n "${MAPBOX_SERVER_TOKEN:-}" ]; then
  supabase secrets set MAPBOX_SERVER_TOKEN="$MAPBOX_SERVER_TOKEN"
else
  echo "⚠ MAPBOX_SERVER_TOKEN is not set. compute-route-distances cannot call Mapbox until you set that function secret."
fi

echo "→ Deploying edge functions"
for f in stripe-setup-laundry stripe-record-bag-count stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook send-push delete-account compute-route-distances; do
  supabase functions deploy "$f"
done

echo "✓ Backend ready. Scheduling saves a card (stripe-setup-laundry). The bag charge is stripe-record-bag-count."
