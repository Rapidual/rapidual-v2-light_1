#!/usr/bin/env bash
# A skipped or to-do test stays green while the thing it checks is broken.
# Fix it, or delete it and write down why.
set -euo pipefail
cd "$(dirname "$0")/.."
found=0
look() { if git grep -nE "$1" -- "${@:2}"; then found=1; fi; }
look '\b(it|describe|test)\.(skip|only|todo)\b|\b(xit|xdescribe|fit|fdescribe)\(|Deno\.test\.(ignore|only)|ignore: true' '*.test.ts' '*.test.tsx' '*.deno.ts'
look '^[[:space:]]*select[[:space:]]+(\*[[:space:]]+from[[:space:]]+)?(skip|todo|todo_start)[[:space:]]*\(' 'supabase/tests/*.sql'
if [ "$found" -ne 0 ]; then echo "Skipped tests are listed above. They pass without checking anything." >&2; exit 1; fi
echo "no skipped tests"
