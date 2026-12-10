#!/usr/bin/env bash
# Apply supabase/migrations in numeric order.
# The refusal rule lives in scripts/migration_order.py and is the same one
# scripts/apply_migs.py uses for the hosted database.
#
# Connection: DATABASE_URL. The URL is never printed.
# Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
set -euo pipefail
cd "$(dirname "$0")/.."
exec python3 scripts/apply_migs.py "$@"
