#!/bin/sh
# P42-1. Functions that authenticate with their own secret must set verify_jwt = false.
set -eu
file=supabase/config.toml
fail=0
check() {
  name=$1
  if ! awk -v name="$name" '
    $0 == "[functions." name "]" { found=1; next }
    found && /^\[/ { exit }
    found && $0 ~ /^verify_jwt = false$/ { ok=1 }
    END { exit ok ? 0 : 1 }
  ' "$file"; then
    echo "verify_jwt = false is missing for ${name}" >&2
    fail=1
  fi
}
check stripe-webhook
check settle-job-holds
check reconcile-stale-holds
check stripe-watch
check settle-shop-orders
check run-driver-payouts
check driver-payouts
check run-partner-payouts
check partner-payouts
check send-push
check stripe-record-bag-count
check stripe-retry-laundry
check stripe-sweep-abandoned-carts
check send-backend-alert
check checkr-webhook
check notify-transactional
check comms-dispatcher
check comms-webhook
check retailer-webhook-shopify
check retailer-webhook-square
check retailer-catalog-sync
exit "$fail"
