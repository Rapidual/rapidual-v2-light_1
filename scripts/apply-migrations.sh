#!/usr/bin/env bash
# Apply supabase/migrations in numeric order.
# The default is --mode apply, the deploy gate. --mode pr is the CI check
# against the base branch. Both rules live in scripts/migration_order.py.
#
# Connection: DATABASE_URL. The URL is never printed.
# Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
set -euo pipefail
cd "$(dirname "$0")/.."
exec python3 scripts/apply_migs.py "$@"
