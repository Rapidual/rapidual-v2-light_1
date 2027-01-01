#!/usr/bin/env bash
# Two concurrent laundry claims must leave one payment row.
# The database password comes from PGPASSWORD or DATABASE_URL. It is not
# written into this file and it is not printed.
set -euo pipefail

if [[ -z "${PGPASSWORD:-}" && -n "${DATABASE_URL:-}" ]]; then
  PGPASSWORD="$(python3 - <<'PY'
import os
from urllib.parse import urlparse
url = urlparse(os.environ["DATABASE_URL"])
print(url.password or "", end="")
PY
)"
  export PGPASSWORD
  export PGHOST="${PGHOST:-$(python3 - <<'PY'
import os
from urllib.parse import urlparse
print(urlparse(os.environ["DATABASE_URL"]).hostname or "")
PY
)}"
  export PGPORT="${PGPORT:-$(python3 - <<'PY'
import os
from urllib.parse import urlparse
print(urlparse(os.environ["DATABASE_URL"]).port or 5432)
PY
)}"
  export PGUSER="${PGUSER:-$(python3 - <<'PY'
import os
from urllib.parse import urlparse
print(urlparse(os.environ["DATABASE_URL"]).username or "postgres")
PY
)}"
  export PGDATABASE="${PGDATABASE:-$(python3 - <<'PY'
import os
from urllib.parse import urlparse
print((urlparse(os.environ["DATABASE_URL"]).path or "/postgres").lstrip("/"))
PY
)}"
fi

: "${PGPASSWORD:?Set PGPASSWORD or DATABASE_URL}"
: "${PGHOST:?Set PGHOST or DATABASE_URL}"
: "${PGPORT:?Set PGPORT or DATABASE_URL}"
: "${PGUSER:?Set PGUSER or DATABASE_URL}"
: "${PGDATABASE:?Set PGDATABASE or DATABASE_URL}"

RACE_USER="c15f0000-0000-4000-8000-0000000000f1"
RACE_ORDER="c15f0000-0000-4000-8000-0000000000e2"
export PGPASSWORD PGHOST PGPORT PGUSER PGDATABASE

cleanup() {
  psql -v ON_ERROR_STOP=1 -q -c "delete from public.payments where order_id = '${RACE_ORDER}'; delete from public.orders where id = '${RACE_ORDER}'; delete from auth.users where id = '${RACE_USER}';" >/dev/null || true
}
trap cleanup EXIT

# The password is passed as a psql variable, not as a SQL literal in the repo.
psql -v ON_ERROR_STOP=1 -v dbpass="$PGPASSWORD" -f "$(dirname "$0")/race-one-charge.sql"
echo "race-one-charge: exactly one live charge"
