#!/usr/bin/env bash
# Supabase's own servers, built for this Mac, at the versions the Supabase CLI in our workflows starts.
#   bash e2e/native/servers.sh OUT_DIR
set -euo pipefail
AUTH=v2.185.0 POSTGREST=v14.3 STORAGE=v1.33.5
out=${1:?where to put them}; rm -rf "$out"; mkdir -p "$out"
tmp=$(mktemp -d); cd "$tmp"

git clone --quiet --depth 1 --branch "$AUTH" https://github.com/supabase/auth.git
(cd auth && CGO_ENABLED=0 go build -ldflags "-X github.com/supabase/auth/internal/utilities.Version=$AUTH" -o "$out/auth" . && cp -R migrations "$out/auth-migrations")

git clone --quiet --depth 1 --branch "$STORAGE" https://github.com/supabase/storage.git
(cd storage && npm ci --no-audit --no-fund --loglevel=error && npm run build && mkdir "$out/storage" && cp -R dist migrations node_modules package.json "$out/storage/")

# Last, because its being there means the rest are too.
gh release download "$POSTGREST" -R PostgREST/postgrest -p '*macos-aarch64*' -O postgrest.tar.xz
tar xf postgrest.tar.xz && mv postgrest "$out/postgrest" && chmod +x "$out/postgrest"
