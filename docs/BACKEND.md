# Backend

## Migration numbers

Versions come from the files in `supabase/migrations`. `scripts/migration_order.py` is the check. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it.

`scripts/retired-migration-versions.txt` is the only extra list, and it is rarely edited. A retired number is never reused. Gap checks skip it. A retired number above the highest file is not a gap. A file that uses a retired number is refused.

| Number | Where it stands |
| --- | --- |
| 0019 | Retired 2026-12-10. #35 renamed it to 0025. |
| 0023 | Retired 2026-12-10. Shop was renumbered off this slot. |
| 0024 | #37, live-charge duplicates. |
| 0025 | #35, laundry charge follow-ups. |
| 0026 | #42. |
| 0027 | P31-6 follow-up. |

Shop takes the next free number when its PR opens.

### Apply mode

`--mode apply` is the default. It is the gate at deploy, along with merge order. The checkout must be contiguous from `0001` except retired numbers. Check-only refuses a pending file whose number is lower than the highest version recorded on the target. It also refuses a recorded version that has no file in this checkout. A missing file such as `0010` is a gap, and the refusal names `0010`.

`scripts/apply-migrations.sh` uses this mode. Offline check: `APPLIED_VERSIONS=0001,0002,... --check-only`.

### PR mode

`--mode pr` is for CI on a stacked or independent checkout, which does not contain every historical file. CI passes `github.event.pull_request.base.sha` and falls back to the base ref name. It fetches that exact commit and prints the ref and sha. A push that is not a pull request compares against `origin/main`. An empty base sha is a failure.

New files must be numbered above every file on that base commit, with no duplicates, no retired numbers, and no malformed names. Versions are the integer value of the leading digits, and the filename must use exactly four digits, so `026_x.sql` is the same version as `0026_x.sql` and is also the wrong width. A gap between the base's highest file and the PR's files is allowed only in this mode. The checker prints a warning that lists the numbers it expects from other PRs.

Once a migration has a QA GO it is frozen. PR mode fails on any modify, rename, or delete of a migration file that exists on the PR's base sha, and also on `origin/main`. It compares git blob ids and lists each offending file. That covers migrations already merged to `main` and migrations that exist only on a stacked parent. There is no hand-maintained manifest, and a future PR does not edit a list to freeze a file.

PR mode also prints one log line for each new or changed migration file: `migration-blob`, the four-digit version, the filename, and the git blob id. Both the PR base sha and `origin/main` must resolve. A missing ref fails the check.

A new migration is the next file at the end of the sequence, `supabase/migrations/NNNN_description.sql`. That PR does not edit a required-version list.

### Sibling pull requests

`scripts/migration-siblings.py` lists open pull requests and `main` through the GitHub API. It does not check those heads out. It reads each `supabase/migrations` tree and fails when one version number maps to two different blobs, naming the pull requests that hold them. An API error fails the job. The workflow runs on pull requests and hourly. It is not a required check: a conflict between two open pull requests fails the job on every open pull request, which would block unrelated merges.

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.
