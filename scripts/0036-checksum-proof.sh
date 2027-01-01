#!/usr/bin/env bash
# Record 0036 on a scratch database and print the checksum row.
# DATABASE_URL is the local connection. It is not printed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "Set DATABASE_URL" >&2
  exit 2
fi
exec python3 "$ROOT/scripts/0036-checksum-proof.py"
