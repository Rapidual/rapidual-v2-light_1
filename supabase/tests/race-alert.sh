#!/usr/bin/env bash
# P42-5. Five overlapping claims of one fingerprint produce one send.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

FP="fp-race-$(date +%s)-$$"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q -t -A)
"${PSQL[@]}" -c "delete from private.alert_claims where fingerprint = '${FP}';" >/dev/null

tmpdir=$(mktemp -d)
for i in 1 2 3 4 5; do
  "${PSQL[@]}" -c "select public.claim_alert_send('${FP}');" >"${tmpdir}/${i}" &
done
wait

wins=$(cat "${tmpdir}"/* | grep -cE '^[0-9a-fA-F-]{36}$' || true)
rm -rf "${tmpdir}"
"${PSQL[@]}" -c "delete from private.alert_claims where fingerprint = '${FP}';" >/dev/null
if [[ "$wins" != "1" ]]; then
  echo "P42-5 expected 1 claim, got ${wins}" >&2
  exit 1
fi
echo "P42-5 five overlapping claims produced one send"
