#!/usr/bin/env bash
# 0034 replaces redaction helpers. Rollback drops them and restores the 0031
# function. Applying the migration again brings the same definitions back.
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q -t -A)
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

defn() {
  "${PSQL[@]}" -c "select md5(pg_get_functiondef('private.redact_text(text)'::regprocedure))"
}
present() {
  "${PSQL[@]}" -c "select to_regprocedure('private.redact_card_runs(text)') is not null"
}

before="$(defn)"
if [[ "$(present)" != "t" ]]; then
  echo "0034 helpers are not installed" >&2
  exit 1
fi

"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/0034_alert_redaction_followups.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/0034_alert_redaction_followups.sql" >/dev/null
if [[ "$(present)" != "f" ]]; then
  echo "rollback left redact_card_runs in place" >&2
  exit 1
fi
rolled="$(defn)"
if [[ "$rolled" == "$before" ]]; then
  echo "rollback did not restore the 0031 redaction" >&2
  exit 1
fi

"${PSQL[@]}" -f "$ROOT/supabase/migrations/0034_alert_redaction_followups.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/0034_alert_redaction_followups.sql" >/dev/null
after="$(defn)"
if [[ "$after" != "$before" || "$(present)" != "t" ]]; then
  echo "reapply did not restore 0034: before=$before after=$after present=$(present)" >&2
  exit 1
fi
echo "0034 rollback round trip passed"
